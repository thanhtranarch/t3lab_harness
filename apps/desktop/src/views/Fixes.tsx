import type { LocalServerScan } from "@t3lab/protocol";
import { useContext, useState, type ReactNode } from "react";
import { AppStateContext } from "../core/appState";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { KIND_NAME } from "./FindLocalServers";
import { requestProviderFocus } from "./providerFocus";

/**
 * The buttons of an empty state (UX06): a message that something is missing carries the button that
 * fixes it, not the way to the page where it can be fixed.
 */

/** Opens a section of Connections or Settings (`#addins`, `#local-model`). Nothing outside the app's own window (the small window, a phone). */
export function GoTo({ view, section, account, children }: {
  view: "connections" | "settings"; section: string; children: ReactNode;
  /** With section "providers": the account whose row opens. */
  account?: string;
}) {
  const app = useContext(AppStateContext);
  if (!app) return null;
  return (
    <button type="button" className="t3-btn t3-btn--sm" onClick={() => { if (account) requestProviderFocus(account); location.hash = section; app.setView(view); }}>{children}</button>
  );
}

/** Opens the project dialog: at the folder of the current project, or for a new one. With `label`, at the top of its settings. */
export function ChooseProject({ label }: { label?: string }) {
  const t = useT();
  const app = useContext(AppStateContext);
  if (!app) return null;
  return <button type="button" className="t3-btn t3-btn--sm" onClick={() => app.openProjectDialog(app.project ? { mode: "edit", ...(label ? {} : { focus: "folder" as const }) } : { mode: "new" })}>{label ?? t("project.chooseFolder")}</button>;
}

/** Finds the model servers that run on this PC (127.0.0.1 only) and adds those the app does not have. The number of servers found. */
export async function addRunningServers(core: Pick<CoreClient, "call">, label: (s: LocalServerScan["servers"][number]) => string): Promise<number> {
  const { servers } = await core.call("provider.findLocalServers", {});
  for (const s of servers) if (!s.accountId) await core.call("provider.addServer", { label: label(s), baseUrl: s.baseUrl });
  return servers.length;
}

/** "Find on this PC": one click finds and adds the local model servers; `onAdded` reads the list again. */
export function FindServersButton({ onAdded }: { onAdded: () => void }) {
  const t = useT();
  const core = useCore();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const run = async () => {
    setBusy(true);
    setNote(undefined);
    try {
      const count = await addRunningServers(core, (s) => t("find.label", { name: KIND_NAME[s.kind] || t("find.serverAtPort", { port: s.port }) }));
      setNote({ text: count ? t("welcome.allServersFound", { count }) : t("fix.noServerRuns") });
      if (count) onAdded();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void run()}>{t(busy ? "find.finding" : "fix.findServers")}</button>
      {note && <span className={`hint ${note.error ? "err" : "t3-muted"}`} role={note.error ? "alert" : "status"}>{note.text}</span>}
    </>
  );
}

/** What is missing, in one line, with its buttons in the row. */
export function Missing({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return <div className="missing"><span className="t3-muted hint">{text}</span>{children}</div>;
}
