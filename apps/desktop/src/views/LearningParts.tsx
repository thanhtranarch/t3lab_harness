/**
 * Learning from use (docs/architecture.md 7.3, 7.6, 9.5, 11): the safety scanner's warning, skill
 * proposal cards (chat and Skills screen) and the learning review settings. Proposals are only
 * proposals: Apply goes through skills.save with the proposal's id, and flagged text needs the
 * explicit "Apply anyway".
 */
import { useFeature } from "../core/features";
import { isLocalWhere, scanText, type LearningSettings, type ModelChoice, type ProviderAccount, type ScanFinding, type ScanFindingKind, type SkillProposal, type TrainingExportResult } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { useModelLists } from "./AutoPool";
import { Diff } from "./ChangeSetPanel";
import { Info } from "./Sections";
import { Dot } from "./Dots";

const KIND_KEY: Record<ScanFindingKind, MessageKey> = {
  instruction_override: "learn.kindInstruction",
  invisible_unicode: "learn.kindInvisible",
  hidden_html: "learn.kindHtml",
  credential: "learn.kindCredential",
};

/** True for the Core's refusal of flagged text (English, or as the UI translated it). */
export const isFlaggedError = (message: string | undefined): boolean => !!message && /^(?:Flagged by the safety scanner|Trình quét an toàn đã đánh dấu)/.test(message);

/** What the scanner finds in a text, the same check the Core makes. */
export const flagsOf = (text: string): ScanFinding[] => scanText(text).findings;

/** The scanner's warning: each finding's kind and where it is. */
export function ScanFlags({ flags }: { flags: readonly ScanFinding[] }) {
  const t = useT();
  if (!flags.length) return null;
  return (
    <div className="scan-flags" role="alert">
      <p><i className="codicon codicon-warning" aria-hidden="true" /> {t("learn.flagged")}</p>
      <ul>
        {flags.map((f, i) => (
          <li key={i}><span className="t3-tag tag-write">{t(KIND_KEY[f.kind])}</span> <span className="t3-data">{f.excerpt}</span></li>
        ))}
      </ul>
      <p className="t3-faint hint">{t("learn.flaggedHint")}</p>
    </div>
  );
}

/**
 * Applies a skill proposal with the user's skills.save (UI token only). A patch to a skill shared
 * from the team folder is saved as the user's own copy (LM24).
 */
export function applySkillProposal(core: CoreClient, p: SkillProposal, acceptFlagged: boolean) {
  return core.call("skills.save", { skill: p.skill, createOnly: p.action === "create", proposalId: p.id, ...(acceptFlagged ? { acceptFlagged: true } : {}), ...(p.shared ? { asCopy: true } : {}) });
}

/** A skill proposal with its diff: Apply (or Apply anyway when flagged) and Reject. */
export function SkillProposalCard({ p, status, via, onDone }: { p: SkillProposal; status?: SkillProposal["status"]; via?: string; onDone?: () => void }) {
  const t = useT();
  const core = useCore();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const st = status ?? p.status;
  const flagged = p.flags.length > 0;
  const act = (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    f().then(() => onDone?.(), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <section className="t3-card remember proposal skill-proposal" aria-label={t("learn.skillProposal")}>
      <div className="perm-head">
        <span className="t3-label">{t("learn.proposedBy", { agent: p.agentLabel })}</span>
        {via && <span className="t3-tag tag-via">{t("chat.via", { name: via })}</span>}
        <span className="t3-tag">{p.action === "create" ? t("learn.newSkill") : t("learn.skillChange")}</span>
        <span className="t3-data">/{p.slug}</span>
        <span className="grow" />
        {st !== "proposed" && <span className={`t3-status ${st === "applied" ? "t3-status--ok" : "t3-status--ring"}`}>{st === "applied" ? t("learn.applied") : t("learn.rejected")}</span>}
      </div>
      {p.reason && <p className="t3-muted">{p.reason}</p>}
      <p className="t3-faint hint">{p.shared ? t("learn.sharedNote") : p.skill.source === "project" ? t("learn.forProject") : t("learn.forMine")}</p>
      {st === "proposed" && <Diff content={{ before: p.before, after: p.after }} />}
      {st === "proposed" && <ScanFlags flags={p.flags} />}
      {st === "proposed" && (
        <div className="perm-actions">
          <button className={`t3-btn t3-btn--sm ${flagged ? "t3-btn--danger" : "t3-btn--primary"}`} disabled={busy} onClick={() => act(() => applySkillProposal(core, p, flagged))}>
            {flagged ? t("learn.applyAnyway") : p.shared ? t("learn.saveAsCopy") : t("common.apply")}
          </button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => act(() => core.call("skills.rejectProposal", { id: p.id }))}>{t("hub.reject")}</button>
        </div>
      )}
      {st === "proposed" && <p className="t3-faint hint">{t("learn.notUsedSkill")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}

/** Proposed skills that wait (Skills screen). */
export function WaitingSkillProposals({ projectId, onApplied }: { projectId: string; onApplied: () => void }) {
  const t = useT();
  const core = useCore();
  const [list, setList] = useState<SkillProposal[]>([]);
  const load = () => void core.call("skills.proposals", { ...(projectId ? { projectId } : {}) }).then(setList, () => setList([]));
  useEffect(load, [core, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  return (
    <section className="skills-waiting" aria-label={t("learn.waitingSkills")}>
      <h2 className="t3-title section">{t("learn.waitingSkills")} <span className="t3-faint t3-data">{list.length}</span></h2>
      {list.map((p) => <SkillProposalCard key={p.id} p={p} onDone={() => { load(); onApplied(); }} />)}
    </section>
  );
}

const modelKey = (m: ModelChoice | null) => (m ? `${m.accountId}\u0000${m.model}` : "");

/** LM11: writes the approved runs and recipes, scrubbed, as a JSONL file on this PC. */
export function TrainingExport({ initial }: { initial?: TrainingExportResult }) {
  const t = useT();
  const core = useCore();
  const [r, setR] = useState<TrainingExportResult | undefined>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const run = () => {
    setBusy(true);
    setErr(undefined);
    core.call("training.export", {}).then(setR, (e: Error) => setErr(e.message)).finally(() => setBusy(false));
  };
  const removed = r ? Object.values(r.removed).reduce((a, b) => a + b, 0) : 0;
  return (
    <div className="ctx-row">
      <span className="ctx-label">{t("learn.export")}</span>
      <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={run}>{busy ? t("learn.exporting") : t("learn.exportBtn")}</button>
      <span className="t3-faint ctx-hint">
        {err ?? (r ? (r.file ? t("learn.exported", { n: r.examples, runs: r.fromRuns, recipes: r.fromRecipes, file: r.file, removed, held: r.heldOut }) : t("learn.exportNone")) : t("learn.exportHint"))}
      </span>
    </div>
  );
}

/** Settings → Learning: the post-run learning review (off by default). */
export function LearningSettingsPanel() {
  const t = useT();
  const core = useCore();
  const [s, setS] = useState<LearningSettings>();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [helper, setHelper] = useState<{ accountId: string; model: string; local: boolean }>();
  // Also when the switch changed on the Features page: this page stays mounted.
  const switchedOn = useFeature("learning")?.on;
  useEffect(() => {
    core.call("learning.settings", {}).then((r) => (setS(r.settings), setHelper(r.helper)), (e: Error) => setStatus({ ok: false, text: e.message }));
    core.call("providers.list", {}).then((a) => setAccounts(a.filter((x) => x.kind !== "mock")), () => setAccounts([]));
  }, [core, switchedOn]);
  // The models come from each provider's live list; local servers first (never a fixed model id).
  const lists = useModelLists(accounts, !!s);
  if (!s) return status ? <p className="hint err">{status.text}</p> : null;
  const save = (next: LearningSettings) => {
    setS(next);
    core.call("learning.setSettings", { settings: next }).then((r) => (setS(r), setStatus({ ok: true, text: t("common.saved") })), (e: Error) => setStatus({ ok: false, text: e.message }));
  };
  const local = accounts.filter((a) => isLocalWhere(a.where));
  const cloud = accounts.filter((a) => !isLocalWhere(a.where));
  const options = (group: ProviderAccount[]) => group.flatMap((a) => (lists[a.id] ?? []).filter((m) => !/embed/i.test(m.id)).map((m) => <option key={`${a.id}/${m.id}`} value={modelKey({ accountId: a.id, model: m.id })}>{a.label}<Dot />{m.id}</option>));
  const current = modelKey(s.model);
  const known = !s.model || accounts.some((a) => a.id === s.model!.accountId && (lists[a.id] ?? []).some((m) => m.id === s.model!.model));
  return (
    <>
      <Info short text={t("learn.lead")} />
      {!s.enabled && helper?.local && (
        <p className="hint">
          {t("learn.helperOffer", { model: helper.model })} <button className="t3-btn" onClick={() => save({ ...s, enabled: true })}>{t("learn.turnOnFree")}</button>
        </p>
      )}
      <div className="ctx-rows">
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.enabled")}</span>
          <input type="checkbox" checked={s.enabled} onChange={(e) => save({ ...s, enabled: e.target.checked })} />
          <span className="t3-faint ctx-hint">{t("learn.neverExternal")}</span>
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.minToolCalls")}</span>
          <span className="guard-num">
            <input className="t3-input t3-data" type="number" min={1} max={100} aria-label={t("learn.minToolCalls")} value={s.minToolCalls} disabled={!s.enabled}
              onChange={(e) => setS({ ...s, minToolCalls: Math.min(100, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} onBlur={() => save(s)} />
            <span className="t3-faint">{t("learn.toolCallsUnit")}</span>
          </span>
          <span />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.onCorrection")}</span>
          <input type="checkbox" checked={s.onCorrection} disabled={!s.enabled} onChange={(e) => save({ ...s, onCorrection: e.target.checked })} />
          <span />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.onThumbsDown")}</span>
          <input type="checkbox" checked={s.onThumbsDown} disabled={!s.enabled} onChange={(e) => save({ ...s, onThumbsDown: e.target.checked })} />
          <span />
        </label>
        <label className="ctx-row" title={t("learn.improveLocalModelHint")}>
          <span className="ctx-label">{t("learn.improveLocalModel")}</span>
          <input type="checkbox" checked={s.improveLocalModel} onChange={(e) => save({ ...s, improveLocalModel: e.target.checked })} />
          <span />
        </label>
        {s.improveLocalModel && <TrainingExport />}
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.model")}<Info text={t("learn.costNote")} /></span>
          <select className="t3-select" value={current} disabled={!s.enabled} onChange={(e) => {
            const [accountId, model] = e.target.value.split("\u0000");
            save({ ...s, model: accountId && model ? { accountId, model } : null });
          }}>
            <option value="">{t("learn.modelAuto")}</option>
            {!known && s.model && <option value={current}>{s.model.accountId}<Dot />{s.model.model}</option>}
            {local.length > 0 && <optgroup label={t("learn.localGroup")}>{options(local)}</optgroup>}
            {cloud.length > 0 && <optgroup label={t("learn.cloudGroup")}>{options(cloud)}</optgroup>}
          </select>
          <span />
        </label>
      </div>
      {status && <p className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</p>}
    </>
  );
}
