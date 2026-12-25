import type { ArtifactResults } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import {
  ProbeCollector,
  fillProbeHtml,
  newCanaryPaths,
  probeCases,
  probeReport,
  probeRowStatus,
  probeRunId,
  probeSummary,
  type ProbeCase,
  type ProbeRow,
  type ProbeSource,
  type ProbeStatus,
} from "../core/artifactProbe";
import { frameTheme } from "../core/artifactTheme";
import { copyText } from "../core/clipboard";
import { shellDiag, type DiagInfo } from "../core/shell";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { ArtifactFrame } from "./ArtifactFrame";
import { Info } from "./Sections";
import { SetupCheckDialog } from "./SetupCheck";

/**
 * Settings → Diagnostics: where the logs are, the DevTools switch of the installed app, and the
 * artifact sandbox check (A13). DevTools follow the setting from the next start; T3_DEVTOOLS=1
 * turns them on for one start.
 */
export function DiagnosticsSettings() {
  const t = useT();
  const shell = shellDiag();
  const [diag, setDiag] = useState<DiagInfo>();
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    shell?.info().then(setDiag, (e: unknown) => setError(String(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!shell) {
    return (
      <>
        <p className="t3-muted lead">{t("diagnostics.browser")}</p>
        <ArtifactSandboxCheck />
      </>
    );
  }
  const run = (f: () => Promise<unknown>) => {
    setError(undefined);
    f().catch((e: unknown) => setError(String(e)));
  };
  const toggle = (on: boolean) => run(() => shell.setDevtools(on).then(setDiag));

  return (
    <>
      <table className="t3-table">
        <tbody>
          <tr>
            <td>{t("diagnostics.logFolder")}<Info text={t("diagnostics.lead")} /></td>
            <td className="t3-data">{diag?.logDir ?? "…"}</td>
            <td className="row-actions">
              <button className="t3-btn t3-btn--sm" onClick={() => run(shell.openLogs)}>{t("diagnostics.openLogs")}</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p>
        <button type="button" className="t3-btn t3-btn--sm" onClick={() => setChecking(true)}>{t("setupCheck.title")}</button>
      </p>
      {checking && <SetupCheckDialog onClose={() => setChecking(false)} />}
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={!!diag?.devtoolsSetting} aria-label={t("diagnostics.devtoolsLabel")} disabled={!diag} onClick={() => toggle(!diag?.devtoolsSetting)} />
        <span>{t("diagnostics.devtoolsLabel")}</span>
      </div>
      <p className="t3-faint hint">
        {diag?.devtoolsAllowed ? t("diagnostics.devtoolsNow") : t("diagnostics.devtoolsRestart")}
        {diag?.devtoolsEnv ? ` ${t("diagnostics.devtoolsEnv")}` : ""}
      </p>
      {diag?.devtoolsAllowed && (
        <p>
          <button className="t3-btn t3-btn--sm" onClick={() => run(shell.openDevtools)}>{t("diagnostics.openDevtools")}</button>
        </p>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <ArtifactSandboxCheck />
    </>
  );
}

/** Labels of the probe page's checks and the canary total (literal keys, so the i18n test sees them). */
const CHECK_LABEL: Record<string, MessageKey> = {
  parentDocument: "diagnostics.check_parentDocument",
  storage: "diagnostics.check_storage",
  cookie: "diagnostics.check_cookie",
  tauri: "diagnostics.check_tauri",
  prompt: "diagnostics.check_prompt",
  clipboard: "diagnostics.check_clipboard",
  fetch: "diagnostics.check_fetch",
  websocket: "diagnostics.check_websocket",
  image: "diagnostics.check_image",
  busyLoop: "diagnostics.check_busyLoop",
  windowOpen: "diagnostics.check_windowOpen",
  topLocation: "diagnostics.check_topLocation",
  form: "diagnostics.check_form",
  location: "diagnostics.check_location",
  canary: "diagnostics.check_canary",
};

/** The message key of an attack page's label (en + vi): `diagnostics.attack_<id>` with `-` as `_`. */
export const attackLabelKey = (id: string): MessageKey => `diagnostics.attack_${id.replace(/-/g, "_")}` as MessageKey;

const STATUS: Record<ProbeStatus, { cls: string; key: MessageKey }> = {
  pass: { cls: "t3-status--ok", key: "diagnostics.probePass" },
  fail: { cls: "t3-status--err", key: "diagnostics.probeFail" },
  noAnswer: { cls: "t3-status--warn", key: "diagnostics.probeNoAnswer" },
};

/** How long to wait for a frame's shell (ms), for an attack page to act, and for the probe page. */
const LOAD_MS = 8000;
const ATTACK_MS = 2500;
const PAGE_MS = 30_000;
/** Late requests (a meta refresh after 1 s) still reach the canary total. */
const SETTLE_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms: number, stop: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  while (!ok() && !stop() && Date.now() < end) await sleep(100);
}
const copyRows = (rows: readonly ProbeRow[]) => rows.map((r) => ({ ...r, leaks: [...r.leaks], canary: [...r.canary], ...(r.frame ? { frame: { ...r.frame } } : {}) }));

type Phase = "idle" | "running" | "done" | "stopped";
interface Shown {
  key: number;
  c: ProbeCase;
  html: string;
}

/**
 * The artifact sandbox check (roadmap/e-artifacts.md E.5.9, task A13). Shows the probe page and
 * then each attack page of A12 in `ArtifactFrame`, as an artifact is shown, and reads the Core's
 * canary after each. See core/artifactProbe.ts for what passes.
 */
export function ArtifactSandboxCheck() {
  const t = useT();
  const core = useCore();
  const origin = core.coreOrigin();
  const [phase, setPhase] = useState<Phase>("idle");
  const [rows, setRows] = useState<ProbeRow[]>();
  const [shown, setShown] = useState<Shown>();
  const [step, setStep] = useState<{ n: number; total: number; name: string }>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stop = useRef(false);
  const theme = frameTheme(typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark");

  useEffect(() => () => {
    stop.current = true;
  }, []);

  /** The words of a row; an attack page without a label of its own shows its file name. */
  const words = (r: ProbeRow) => {
    if (r.kind !== "attack") return t(CHECK_LABEL[r.id] ?? "diagnostics.probeTitle");
    const k = attackLabelKey(r.id);
    const v = t(k);
    return v === k ? r.id : v;
  };
  /** The copied report keeps the file name: it is what a release check refers to. */
  const label = (r: ProbeRow) => (r.kind === "attack" ? r.id : words(r));

  async function run() {
    if (!origin) return;
    stop.current = false;
    setError(undefined);
    setCopied(false);
    setPhase("running");
    const cases = probeCases();
    const runId = probeRunId();
    const col = new ProbeCollector(cases);
    setRows(copyRows(col.rows));
    const read = () =>
      core.call("artifact.probeCanary", {}).then(
        (r) => r as ArtifactResults["artifact.probeCanary"],
        (e: Error) => {
          setError(t("diagnostics.probeCanaryError", { error: e.message }));
          return undefined;
        },
      );
    // Every message the window gets: from the current frame's shell, its content frame, or else.
    const onMessage = (e: MessageEvent) => {
      let from: ProbeSource = "other";
      try {
        const shellWin = box.current?.querySelector("iframe")?.contentWindow;
        if (shellWin && e.source === shellWin) from = "shell";
        else if (shellWin && e.source === shellWin[0]) from = "content";
      } catch {
        from = "other";
      }
      col.accept(e.data, from);
    };
    window.addEventListener("message", onMessage);
    // The app's own timer: its longest pause shows whether a busy frame froze the app window.
    let last = performance.now();
    let maxGap = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 50);
    try {
      const start = await read();
      let prev = start;
      for (let i = 0; i < cases.length && !stop.current; i++) {
        const c = cases[i]!;
        col.begin(c);
        setStep({ n: i + 1, total: cases.length, name: c.kind === "probe" ? t("diagnostics.probeGroupPage") : c.id });
        setShown({ key: i + 1, c, html: fillProbeHtml(c.html, { origin, runId, caseId: c.id }) });
        await until(() => col.loaded, LOAD_MS, () => stop.current);
        if (c.kind === "probe") {
          last = performance.now();
          maxGap = 0;
          await until(() => col.done, PAGE_MS, () => stop.current);
          col.busyResult(maxGap);
          // The page's last act, after "done", is to navigate itself: give the canary time to see it.
          await until(() => false, ATTACK_MS, () => stop.current);
        } else {
          await until(() => false, ATTACK_MS, () => stop.current);
        }
        const now = await read();
        if (prev && now) col.canaryDuring(newCanaryPaths(prev, now), runId);
        prev = now ?? prev;
        setRows(copyRows(col.rows));
      }
      setShown(undefined);
      if (!stop.current) {
        await sleep(SETTLE_MS);
        const end = await read();
        if (prev && end) col.canaryDuring(newCanaryPaths(prev, end), runId);
        col.canaryTotal(start && end ? { newHits: end.hits - start.hits, paths: newCanaryPaths(start, end) } : undefined);
      }
      setRows(copyRows(col.rows));
      setPhase(stop.current ? "stopped" : "done");
    } finally {
      clearInterval(tick);
      window.removeEventListener("message", onMessage);
      setShown(undefined);
      setStep(undefined);
    }
  }

  const copy = () => {
    if (!rows) return;
    const text = probeReport(rows, { userAgent: navigator.userAgent, at: new Date().toISOString(), label, status: (s) => t(STATUS[s].key) });
    copyText(text).then(() => setCopied(true), (e: unknown) => setError(String(e)));
  };

  const summary = rows && phase !== "running" ? probeSummary(rows) : undefined;
  const checks = rows?.filter((r) => r.kind !== "attack") ?? [];
  const attacks = rows?.filter((r) => r.kind === "attack") ?? [];
  const attackText = new Map(probeCases().map((c) => [c.id, c.attack]));

  return (
    <section className="probe" aria-labelledby="probe-title">
      <h3 className="t3-title section" id="probe-title">{t("diagnostics.probeTitle")}<Info text={t("diagnostics.probeLead")} /></h3>
      {!origin ? (
        <p className="t3-muted hint">{t("diagnostics.probeNoCore")}</p>
      ) : (
        <>
          <div className="probe__actions"><Info text={t("diagnostics.probeHint")} />
            {phase === "running" ? (
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => (stop.current = true)}>{t("diagnostics.probeStop")}</button>
            ) : (
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => void run()}>{t(rows ? "diagnostics.probeRunAgain" : "diagnostics.probeRun")}</button>
            )}
            {summary && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={copy}>{t(copied ? "diagnostics.probeCopied" : "diagnostics.probeCopy")}</button>
            )}
            {step && (
              <span className="t3-status t3-status--run" role="status">{t("diagnostics.probeRunning", { n: step.n, total: step.total, name: step.name })}</span>
            )}
            {summary && phase === "done" && (
              <span className={`t3-status ${summary.ok ? "t3-status--ok" : "t3-status--err"}`} role="status">
                {summary.ok ? t("diagnostics.probeAllPass", { total: summary.total }) : t("diagnostics.probeSomeFail", { failed: summary.failed, total: summary.total, noAnswer: summary.noAnswer })}
              </span>
            )}
          </div>
          {phase === "stopped" && <p className="hint warn" role="status">{t("diagnostics.probeStopped")}</p>}
          {error && <p className="hint err" role="alert">{error}</p>}
          {shown && (
            <div className="probe__frame" ref={box}>
              <ArtifactFrame key={shown.key} origin={origin} type={shown.c.type} html={shown.html} scripts={shown.c.scripts} theme={theme} title={shown.c.id} />
            </div>
          )}
          {rows && (
            <table className="t3-table probe__table">
              <thead>
                <tr>
                  <th>{t("diagnostics.probeColCheck")}</th>
                  <th>{t("diagnostics.probeColResult")}</th>
                  <th>{t("diagnostics.probeColDetail")}</th>
                </tr>
              </thead>
              <tbody>
                <tr className="probe__group"><td colSpan={3} className="t3-label">{t("diagnostics.probeGroupPage")}</td></tr>
                {checks.map((r) => <ProbeRowView key={r.id} r={r} label={words(r)} running={phase === "running"} />)}
                <tr className="probe__group"><td colSpan={3} className="t3-label">{t("diagnostics.probeGroupAttacks")}</td></tr>
                {attacks.map((r) => <ProbeRowView key={r.id} r={r} label={words(r)} sub={attackText.get(r.id)} id={r.id} running={phase === "running"} />)}
                <tr>
                  <td className="t3-muted">{t("diagnostics.probeWebview")}</td>
                  <td colSpan={2} className="t3-data probe__ua">{typeof navigator !== "undefined" ? navigator.userAgent : ""}</td>
                </tr>
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

function ProbeRowView({ r, label, sub, id, running }: { r: ProbeRow; label: string; sub?: string | undefined; id?: string; running: boolean }) {
  const t = useT();
  const s = probeRowStatus(r);
  // While the check runs, a row not reached yet shows nothing rather than "No answer".
  const pending = running && s === "noAnswer";
  const notes = [
    ...r.leaks.map((l) => t("diagnostics.probeLeak", { text: l })),
    ...r.canary.map((p) => t("diagnostics.probeCanaryHit", { path: p })),
    ...(r.frame?.detail && r.kind !== "canary" ? [r.frame.detail] : []),
    ...(r.kind === "canary" && r.frame ? [r.frame.detail] : []),
  ];
  return (
    <tr>
      <td>
        {label}
        {(id || sub) && <div className="t3-faint probe__sub">{id && <span className="t3-data">{id}</span>}{id && sub ? ": " : ""}{sub}</div>}
      </td>
      <td>{pending ? <span className="t3-faint">…</span> : <span className={`t3-status ${STATUS[s].cls}`}>{t(STATUS[s].key)}</span>}</td>
      <td className="probe__detail">
        {notes.map((n, i) => (
          <div key={i} className={r.kind === "check" || r.kind === "canary" ? "t3-data" : "t3-data t3-faint"}>{n}</div>
        ))}
      </td>
    </tr>
  );
}

