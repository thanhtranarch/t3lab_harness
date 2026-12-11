import { HOST_ADDINS, type HostAddinId, type ModelChangesSummary } from "@t3lab/protocol";
import { useT } from "../i18n";

/** Mismatched values the card lists before "and N more" (the add-in sends at most 200). */
const LISTED = 20;

/** A read-back value as the card shows it; an empty value is shown as a dash. */
const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v));

/** The program's name for a tool server id ("revit" → "Revit"). */
export function hostApp(server: string): string {
  return HOST_ADDINS[server as HostAddinId]?.app ?? server;
}

/**
 * Under a write in the design app that ran (Monday list question 9): what it created, changed and
 * deleted, what Revit also deleted, and whether the add-in read every value back as written. The
 * agent gets the same counts with the tool's answer and says the write is done only when they match.
 */
export function ModelChangesCard({ changes, server }: { changes: ModelChangesSummary; server: string }) {
  const t = useT();
  const app = hostApp(server);
  const v = changes.verify;
  const bad = Math.max(v.mismatched.length, v.checked - v.matched);
  const partial = v.outcome === "partial";
  return (
    <div className={`model-changes${partial ? " model-changes--bad" : ""}`} role={partial ? "alert" : "status"}>
      <div className="model-changes-head">
        <span className="t3-label">{t("chat.mcTitle", { app })}</span>
        <span className="t3-data">{t("chat.mcCounts", { created: changes.created, modified: changes.modified, deleted: changes.deleted })}</span>
      </div>
      {changes.deletedOther > 0 && <p className="hint warn">{t("chat.mcDeletedOther", { app, count: changes.deletedOther })}</p>}
      {v.outcome === "verified" ? (
        <p className="hint ok">{t("chat.mcVerified", { count: v.checked })}</p>
      ) : partial ? (
        <>
          <p className="hint err">{t("chat.mcPartial", { app, bad, checked: v.checked })}</p>
          {v.mismatched.length > 0 && (
            <ul className="model-changes-rows">
              {v.mismatched.slice(0, LISTED).map((m, k) => (
                <li key={k}><span className="t3-data">{m.id}, {m.field}:</span> {t("chat.mcRow", { expected: shown(m.expected), actual: shown(m.actual) })}</li>
              ))}
              {v.mismatched.length > LISTED && <li className="t3-faint">{t("chat.mcMore", { count: v.mismatched.length - LISTED })}</li>}
            </ul>
          )}
        </>
      ) : (
        <p className="hint warn">{t("chat.mcNotChecked", { app })}</p>
      )}
    </div>
  );
}
