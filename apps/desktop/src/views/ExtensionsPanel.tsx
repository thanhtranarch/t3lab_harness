import { EXTENSION_HOSTS, EXTENSION_TEMPLATES, splitCommandLine, toExtensionId, type Extension, type ExtensionHost, type ExtensionInput, type ExtensionTestResult, type ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { ToolPerms } from "./McpCatalogPanel";
import { ConfirmRemove } from "./ConfirmRemove";
import { Info } from "./Sections";
import { onlyReads } from "../core/access";
import { AccessChip } from "./AccessChip";

const HOST_LABEL: Record<ExtensionHost, MessageKey> = { revit: "ext.hostRevit", autocad: "ext.hostAutocad", other: "ext.hostOther" };
const STATUS: Record<Extension["status"], [string, MessageKey]> = {
  ready: ["t3-status--ok", "conn.connected"],
  starting: ["t3-status--ring", "ext.starting"],
  error: ["t3-status--err", "common.error"],
  stopped: ["t3-status--ring", "ext.stopped"],
};

interface Form {
  host: ExtensionHost;
  label: string;
  id: string;
  idEdited: boolean;
  command: string;
  url: string;
  headers: string;
  args: string;
  env: string;
  cwd: string;
  /** A URL server the user signs in to (OAuth). */
  oauth: boolean;
  /** A client id the server's owner gave; only for a server that does not let the app sign in by itself. */
  clientId: string;
}

const EMPTY: Form = { host: "revit", label: "", id: "", idEdited: false, command: "", url: "", headers: "", args: "", env: "", cwd: "", oauth: false, clientId: "" };

/** The Revizto MCP server: a URL per region (from Revizto), signed in with the user's Revizto account. */
const REVIZTO: Partial<Form> = { host: "other", label: "Revizto", id: "revizto", idEdited: true, command: "", headers: "", oauth: true };

const fromInput = (x: ExtensionInput): Form => ({
  host: x.host, label: x.label, id: x.id, idEdited: true, command: x.command, url: x.url ?? "",
  headers: Object.entries(x.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n"),
  args: x.args.join("\n"), env: Object.entries(x.env).map(([k, v]) => `${k}=${v}`).join("\n"), cwd: x.cwd ?? "", oauth: !!x.oauth, clientId: x.oauthClientId ?? "",
});

/** One argument per line; a single line with spaces is split like a command line. */
function argsOf(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length === 1 && /\s/.test(lines[0]!) ? splitCommandLine(lines[0]!) : lines;
}

function headersOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function envOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/**
 * Connections → Extensions: add MCP servers for Revit, AutoCAD and other tools without editing
 * mcp.json. Paste the config from the server's README (Claude Desktop, Cursor or VS Code) or a
 * command, test it, tick the tools that may run without asking, and add it. It starts at once.
 */
/**
 * `locked`: the IT policy turned extensions off; servers can be turned off and removed, not added,
 * turned on or restarted. `addSignal`: a change opens the add form (a button elsewhere on the page).
 * Each server is one row with an on/off switch; Details shows its command, its tools (runs at once
 * or asks first) and Restart, Edit and Remove. `listEnd`: more rows after the user's own servers,
 * in the same list (the MCP catalogue).
 */
export function ExtensionsPanel({ onChange, locked = false, tools = [], addSignal = 0, noAddButton = false, listEnd = [] }: { onChange: () => void; locked?: boolean; tools?: ToolInfo[]; addSignal?: number; noAddButton?: boolean; listEnd?: ReactNode[] }) {
  const t = useT();
  const core = useCore();
  const [items, setItems] = useState<Extension[]>([]);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"paste" | "form">("paste");
  const [paste, setPaste] = useState("");
  const [found, setFound] = useState<ExtensionInput[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [test, setTest] = useState<ExtensionTestResult>();
  const [read, setRead] = useState<Set<string>>(new Set());
  // The tool filter and trust: tools left out are not offered to agents; untrusted: every tool asks.
  const [include, setInclude] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [untrusted, setUntrusted] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [details, setDetails] = useState<string>();

  const refresh = useCallback(() => void core.call("extensions.list", {}).then(setItems).catch(() => {}), [core]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (addSignal && !locked) setOpen(true);
  }, [addSignal, locked]);

  const useUrl = !!form.url.trim();
  const input = (): ExtensionInput => ({
    id: form.id || toExtensionId(form.label || form.command || form.url),
    label: form.label.trim() || form.command.trim() || form.url.trim(),
    host: form.host,
    command: useUrl ? "" : form.command.trim(),
    ...(useUrl ? { url: form.url.trim() } : {}),
    headers: useUrl ? headersOf(form.headers) : {},
    args: useUrl ? [] : argsOf(form.args),
    env: useUrl ? {} : envOf(form.env),
    ...(form.cwd.trim() ? { cwd: form.cwd.trim() } : {}),
    readTools: untrusted ? [] : [...read],
    ...(useUrl && form.oauth ? { oauth: true, ...(form.clientId.trim() ? { oauthClientId: form.clientId.trim() } : {}) } : {}),
    // After a test the ticks in the Offer column say it all; without one, a pasted include list is kept.
    ...(!test?.ok && include.length ? { includeTools: include } : {}),
    ...(excluded.size ? { excludeTools: [...excluded] } : {}),
    ...(untrusted ? { trust: "untrusted" as const } : {}),
  });
  const set = (patch: Partial<Form>) => {
    setForm((f) => {
      const next = { ...f, ...patch };
      if (!next.idEdited && ("label" in patch || "command" in patch || "url" in patch)) next.id = toExtensionId(next.label || next.command || next.url.replace(/^https?:\/\//, ""));
      return next;
    });
    setTest(undefined);
  };
  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };
  const reset = () => {
    setOpen(false);
    setForm(EMPTY);
    setPaste("");
    setFound([]);
    setWarnings([]);
    setTest(undefined);
    setRead(new Set());
    setInclude([]);
    setExcluded(new Set());
    setUntrusted(false);
    setError(undefined);
  };
  const pick = (x: ExtensionInput) => {
    setForm(fromInput(x));
    setRead(new Set(x.readTools));
    setInclude(x.includeTools ?? []);
    setExcluded(new Set(x.excludeTools ?? []));
    setUntrusted(x.trust === "untrusted");
    setTest(undefined);
    setMode("form");
  };

  const readPaste = () => act("parse", async () => {
    const r = await core.call("extensions.parse", { text: paste });
    setWarnings(r.warnings);
    setFound(r.servers);
    if (r.servers.length === 1) pick(r.servers[0]!);
  });
  const runTest = () => act("test", async () => {
    const r = await core.call("extensions.test", { extension: input() });
    setTest(r);
    // Tools the server marks read-only run without asking by default; the user can change it.
    if (r.ok) setRead(new Set(r.tools.filter((x) => x.risk === "read").map((x) => x.name)));
    if (r.ok) setExcluded(new Set(r.tools.filter((x) => x.offered === false).map((x) => x.name)));
  });
  const save = () => act("save", async () => {
    const saved = await core.call("extensions.save", { extension: input() });
    reset();
    refresh();
    onChange();
    // A server with a sign-in: open the browser at once, the user came here to connect it.
    if (saved.oauth && saved.signIn !== "signed_in") await signIn(saved.id);
  });
  const signIn = (id: string) => act(`signin:${id}`, async () => {
    const p = core.call("extensions.signIn", { id });
    refresh();
    try {
      await p;
    } finally {
      refresh();
      onChange();
    }
  });
  const canTest = !!form.command.trim() !== !!form.url.trim();

  return (
    <div className="ext">
      {(items.length > 0 || listEnd.length > 0) && (
        <ul className="conn-list t3-card" aria-label={listEnd.length ? t("nav.mcpServers") : t("conn.yourMcp")}>
          {items.map((x) => {
            const cmd = x.url ?? [x.command, ...x.args].join(" ");
            return (
              <li key={x.id} className="conn-row" data-ext={x.id}>
                <span className="conn-name">
                  <span title={x.label}>{x.label}</span>
                  <span className="conn-name-sub">{t("mcp.byYou")}</span>
                </span>
                <span className="conn-state">
                  <span className={`t3-status ${x.disabled ? "t3-status--ring" : STATUS[x.status][0]}`} title={x.detail}>{x.disabled ? t("mcp.off") : x.detail ?? t(STATUS[x.status][1])}</span>
                  {!x.disabled && <span className="t3-faint">{t("nav.nTools", { count: x.toolCount })}</span>}
                  <AccessChip readOnly={onlyReads(tools.filter((tool) => tool.server === x.id))} asks={x.trust === "untrusted"} />
                </span>
                <span className="conn-actions">
                  {x.oauth && !x.disabled && x.signIn !== "signed_in" && (
                    <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!!busy || x.signIn === "signing_in"} onClick={() => void signIn(x.id)}>
                      {x.signIn === "signing_in" || busy === `signin:${x.id}` ? t("ext.signingIn") : t("ext.signIn")}
                    </button>
                  )}
                  <button type="button" className="t3-switch" role="switch" aria-checked={!x.disabled} aria-label={t("mcp.switchFor", { name: x.label })}
                    disabled={!!busy || (locked && !!x.disabled)}
                    onClick={() => void act(`toggle:${x.id}`, async () => { await core.call("extensions.setEnabled", { id: x.id, enabled: !!x.disabled }); refresh(); onChange(); })} />
                  <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost conn-more-btn" aria-expanded={details === x.id} onClick={() => setDetails((d) => (d === x.id ? undefined : x.id))}>
                    {t("summary.details")}<i className={`codicon codicon-chevron-${details === x.id ? "up" : "down"}`} aria-hidden="true" />
                  </button>
                </span>
                <div className="conn-sub"><span className="conn-line t3-data" title={cmd}>{cmd}</span></div>
                {x.signInError && x.signIn !== "signed_in" && <p className="hint err">{t("ext.signInFailed")} {x.signInError}</p>}
                {details === x.id && (
                  <div className="conn-more conn-detail">
                    <span className="catalog-badges">
                      <span className="t3-faint">{t(HOST_LABEL[x.host])}</span>
                      <span className="t3-chip">{x.url ? "HTTP" : "stdio"}</span>
                      {x.oauth && <span className="t3-chip">OAuth</span>}
                      {x.trust === "untrusted" && <span className="t3-chip" title={t("ext.untrustedNote")}>{t("ext.untrustedChip")}</span>}
                      {!!(x.includeTools?.length || x.excludeTools?.length) && <span className="t3-chip">{t("ext.filtered")}</span>}
                    </span>
                    {x.disabled ? <p className="t3-faint hint">{t("mcp.noTools")}</p> : <ToolPerms tools={tools.filter((tool) => tool.server === x.id)} />}
                    <div className="conn-detail-actions">
                      {x.oauth && x.signIn === "signed_in" && <button className="t3-btn t3-btn--sm" disabled={!!busy} onClick={() => void act(`signout:${x.id}`, async () => { await core.call("extensions.signOut", { id: x.id }); refresh(); onChange(); })}>{t("ext.signOut")}</button>}
                      {!x.disabled && <button className="t3-btn t3-btn--sm" disabled={!!busy || locked} onClick={() => void act(`restart:${x.id}`, async () => { await core.call("extensions.restart", { id: x.id }); refresh(); onChange(); })}>{t("ext.restart")}</button>}
                      <button className="t3-btn t3-btn--sm" disabled={!!busy || locked} onClick={() => { pick(x); setOpen(true); }}>{t("common.edit")}</button>
                      <ConfirmRemove name={x.label} disabled={!!busy} onRemove={() => void act(`remove:${x.id}`, async () => { await core.call("extensions.remove", { id: x.id }); setDetails(undefined); refresh(); onChange(); })} />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {listEnd}
        </ul>
      )}
      {!open && !locked && !noAddButton && <button className="t3-btn" onClick={() => setOpen(true)}><i className="codicon codicon-add" aria-hidden="true" /> {t("ext.add")}</button>}

      {open && (
        <section className="t3-card ext-card">
          <div className="ext-row" role="radiogroup" aria-label={t("ext.host")}>
            {EXTENSION_HOSTS.map((h) => (
              <button key={h} role="radio" aria-checked={form.host === h} className={`t3-btn t3-btn--sm${form.host === h ? " t3-btn--primary" : ""}`} onClick={() => set({ host: h })}>
                {t(HOST_LABEL[h])}
              </button>
            ))}
          </div>

          <div className="ext-row" role="tablist">
            <button role="tab" aria-selected={mode === "paste"} className={`t3-btn t3-btn--sm t3-btn--ghost${mode === "paste" ? " is-on" : ""}`} onClick={() => setMode("paste")}>{t("ext.pasteTab")}</button>
            <button role="tab" aria-selected={mode === "form"} className={`t3-btn t3-btn--sm t3-btn--ghost${mode === "form" ? " is-on" : ""}`} onClick={() => setMode("form")}>{t("ext.formTab")}</button>
          </div>

          {mode === "paste" && (
            <>
              <textarea className="t3-input t3-data ext-paste" rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'{\n  "mcpServers": {\n    "revit-mcp": { "command": "node", "args": ["C:\\\\tools\\\\revit-mcp\\\\index.js"] }\n  }\n}'} aria-label={t("ext.pasteTab")} />
              <div className="ext-row"><button className="t3-btn t3-btn--primary" disabled={!paste.trim() || !!busy} onClick={() => void readPaste()}>{t("ext.read")}</button><Info text={t("ext.pasteHint")} /></div>
              {found.length > 1 && (
                <div className="ext-row">
                  <span className="t3-label">{t("ext.pick")}</span>
                  {found.map((x) => <button key={x.id} className="t3-btn t3-btn--sm" onClick={() => pick(x)}>{x.label}</button>)}
                </div>
              )}
            </>
          )}
          {warnings.map((w, i) => <p key={i} className="hint err">{w}</p>)}

          {mode === "form" && (
            <>
              <div className="ext-row">
                <span className="t3-label">{t("ext.template")}</span>
                {EXTENSION_TEMPLATES.map((x) => (
                  <button key={x.key} className="t3-btn t3-btn--sm t3-btn--ghost" title={x.hint} onClick={() => set({ command: x.command, args: x.args.join("\n"), oauth: false })}>{x.key}</button>
                ))}
                <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("ext.reviztoHint")} onClick={() => set(REVIZTO)}>{t("ext.revizto")}</button>
              </div>
              {form.oauth && form.label === "Revizto" && <p className="t3-muted hint">{t("ext.reviztoHint")}</p>}
              <div className="ext-grid">
                <label className="t3-field"><span className="t3-label">{t("ext.name")}</span>
                  <input className="t3-input" value={form.label} onChange={(e) => set({ label: e.target.value })} placeholder="Revit MCP" /></label>
                <label className="t3-field"><span className="t3-label">{t("ext.id")}</span>
                  <input className="t3-input t3-data" value={form.id} onChange={(e) => set({ id: e.target.value, idEdited: true })} /></label>
                <label className="t3-field ext-wide"><span className="t3-label">{t("ext.command")}</span>
                  <input className="t3-input t3-data" value={form.command} disabled={useUrl} onChange={(e) => set({ command: e.target.value })} placeholder="python" /></label>
                <label className="t3-field ext-wide"><span className="t3-label">{t("ext.url")}</span>
                  <input className="t3-input t3-data" value={form.url} disabled={!!form.command.trim()} onChange={(e) => set({ url: e.target.value })} placeholder="http://127.0.0.1:8080/mcp" /></label>
                {(useUrl || form.oauth) && (
                  <label className="t3-field ext-wide ext-check"><input type="checkbox" checked={form.oauth} onChange={(e) => set({ oauth: e.target.checked })} /> <span>{t("ext.oauth")}</span></label>
                )}
                {form.oauth && <p className="t3-faint hint ext-wide">{t("ext.oauthNote")}</p>}
                {useUrl && form.oauth && (
                  <label className="t3-field ext-wide"><span className="t3-label">{t("ext.clientId")}</span>
                    <input className="t3-input t3-data" value={form.clientId} maxLength={500} onChange={(e) => set({ clientId: e.target.value })} />
                    <span className="t3-faint hint">{t("ext.clientIdNote")}</span></label>
                )}
                {useUrl && !form.oauth && (
                  <label className="t3-field ext-wide"><span className="t3-label">{t("ext.headers")}</span>
                    <textarea className="t3-input t3-data" rows={2} value={form.headers} onChange={(e) => set({ headers: e.target.value })} placeholder="Authorization: Bearer …" /></label>
                )}
                {!useUrl && <label className="t3-field ext-wide"><span className="t3-label">{t("ext.args")}</span>
                  <textarea className="t3-input t3-data" rows={3} value={form.args} onChange={(e) => set({ args: e.target.value })} placeholder={"C:\\tools\\revit_bridge.py\n--port\n8080"} /></label>}
                {!useUrl && <label className="t3-field"><span className="t3-label">{t("ext.env")}</span>
                  <textarea className="t3-input t3-data" rows={2} value={form.env} onChange={(e) => set({ env: e.target.value })} placeholder="REVIT_PORT=8080" /></label>}
                {!useUrl && <label className="t3-field"><span className="t3-label">{t("ext.cwd")}</span>
                  <input className="t3-input t3-data" value={form.cwd} onChange={(e) => set({ cwd: e.target.value })} /></label>}
              </div>
              <p className="t3-faint hint">{t("ext.envNote")}</p>
              <label className="t3-field ext-check"><input type="checkbox" checked={untrusted} onChange={(e) => setUntrusted(e.target.checked)} /> <span>{t("ext.untrusted")}</span></label>
              <p className="t3-faint hint">{t("ext.untrustedNote")}</p>

              {test && !test.ok && <p className="hint err" role="alert">{t("ext.testFailed")} {test.error}</p>}
              {test?.ok && (
                <>
                  <p className="t3-muted hint">{t("ext.testOk", { count: test.tools.length, time: (test.durationMs / 1000).toFixed(1) })}</p>
                  <table className="t3-table">
                    <thead><tr><th>{t("ext.tool")}</th><th>{t("ext.offer")}</th><th>{t("ext.noAsk")}</th></tr></thead>
                    <tbody>
                      {test.tools.map((x) => (
                        <tr key={x.name}>
                          <td><span className="t3-data">{x.name}</span> <span className="t3-faint">{x.description}</span></td>
                          <td><input type="checkbox" aria-label={t("ext.offer")} checked={!excluded.has(x.name)} onChange={(e) => setExcluded((s) => { const n = new Set(s); e.target.checked ? n.delete(x.name) : n.add(x.name); return n; })} /></td>
                          <td><input type="checkbox" aria-label={t("ext.noAsk")} disabled={untrusted || excluded.has(x.name)} checked={!untrusted && read.has(x.name)} onChange={(e) => setRead((s) => { const n = new Set(s); e.target.checked ? n.add(x.name) : n.delete(x.name); return n; })} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="t3-faint hint">{t("ext.noAskNote")} {t("ext.offerNote")}</p>
                </>
              )}
            </>
          )}
          {error && <p className="hint err" role="alert">{error}</p>}

          <div className="ext-row">
            {mode === "form" && <button className="t3-btn" disabled={!canTest || !!busy} onClick={() => void runTest()}>{busy === "test" ? t("ext.testing") : t("ext.test")}</button>}
            {mode === "form" && form.oauth && useUrl
              ? <button className="t3-btn t3-btn--primary" disabled={!!busy} onClick={() => void save()}>{t("ext.addAndSignIn")}</button>
              : mode === "form" && <button className="t3-btn t3-btn--primary" disabled={!canTest || !!busy || !test?.ok} onClick={() => void save()}>{t("ext.addNow")}</button>}
            {mode === "form" && test && !test.ok && !form.oauth && <button className="t3-btn t3-btn--ghost" disabled={!canTest || !!busy} title={t("ext.addAnywayTitle")} onClick={() => void save()}>{t("ext.addAnyway")}</button>}
            <button className="t3-btn t3-btn--ghost" onClick={reset}>{t("common.cancel")}</button>
          </div>
        </section>
      )}
    </div>
  );
}
