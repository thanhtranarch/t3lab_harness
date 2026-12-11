import { offersRemember, type DeleteConsentSummary, type PermissionDecision, type ToolRisk } from "@t3lab/protocol";
import { handoffTarget, type ThreadTool } from "../core/thread";
import { useT } from "../i18n";
import { riskLabel } from "../i18n/labels";

/** How many titles of an issues.add call the approval card names. */
const SHOWN_TITLES = 3;

/**
 * issues.add files up to 50 issues in one call and asks once for all of them: the card says how
 * many and names the first titles. Undefined for any other tool.
 */
export function issuesAddSummary(tool: { server?: string; name: string; args: unknown }): { count: number; titles: string; more: number } | undefined {
  if (tool.server !== "issues" || tool.name !== "add") return undefined;
  const list = (tool.args as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(list)) return undefined;
  const titles = list.map((i) => (typeof (i as { title?: unknown } | null)?.title === "string" ? (i as { title: string }).title.trim() : "")).filter(Boolean);
  const shown = titles.slice(0, SHOWN_TITLES);
  return { count: list.length, titles: shown.map((t) => `“${t.length > 80 ? `${t.slice(0, 79)}…` : t}”`).join(", "), more: Math.max(0, list.length - shown.length) };
}

/** "2 Doors, 1 Windows" (the categories of a delete_needs_consent refusal, most first; at most 6 named). */
export function deleteList(d: DeleteConsentSummary): string {
  const shown = d.byCategory.slice(0, 6).map((c) => `${c.count} ${c.category}`);
  const rest = d.byCategory.slice(6).reduce((a, c) => a + c.count, 0);
  return rest ? `${shown.join(", ")}, +${rest}` : shown.join(", ") || String(d.total);
}

export function PermissionCard({ tool, onDecide, where, inProject = true }: { tool: Pick<ThreadTool, "server" | "name" | "args"> & { via?: string | { label: string }; risk?: ToolRisk; reason?: string; remote?: { caller: string; agent: string }; web?: { connection: string }; alwaysAsk?: boolean; deletes?: DeleteConsentSummary }; onDecide: (d: PermissionDecision) => void; where?: string; /** Offer "Always allow in this project" (the desktop, in a chat of a project). */ inProject?: boolean }) {
  const t = useT();
  const handoff = handoffTarget(tool);
  if (handoff) {
    // A handoff (Hub 2): asked every time, so there is no "Allow for this chat".
    return (
      <section className="perm t3-card" role="alertdialog" aria-labelledby="perm-title">
        <div className="perm-head">
          <span className="t3-label">{t("chat.handoffTitle")}</span>
          <span className="t3-tag">{t("chat.handoffTag")}</span>
        </div>
        <p id="perm-title" className="perm-title">{t.rich("chat.handoffText", { who: where ?? t("common.theAssistant"), agent: <b>{handoff.label}</b> })}</p>
        {handoff.note && <p className="t3-muted">{t("chat.note", { note: handoff.note })}</p>}
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_once")}>{t("chat.handOff")}</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>{t("chat.keepHere")}</button>
        </div>
      </section>
    );
  }
  const issues = issuesAddSummary(tool);
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby="perm-title">
      <div className="perm-head">
        <span className="t3-label">{t("chat.approvalNeeded")}</span>
        <span className="t3-tag">{tool.risk && tool.risk !== "write" ? riskLabel(tool.risk) : t("chat.changesData")}</span>
        {tool.via && <span className="t3-tag tag-via">{t("chat.via", { name: typeof tool.via === "string" ? tool.via : tool.via.label })}</span>}
        {tool.remote && <span className="t3-tag tag-write">{t("chat.remoteCaller", { caller: tool.remote.caller, agent: tool.remote.agent })}</span>}
        {/* A website asked through the web connector (F.4.3); the connection's name is the user's own. */}
        {tool.web && <span className="t3-tag tag-write">{t("chat.webCaller", { name: tool.web.connection })}</span>}
        {tool.deletes && <span className="t3-tag tag-destructive">{t("chat.deletesTag")}</span>}
      </div>
      <p id="perm-title" className="perm-title">{t.rich("chat.wantsToRun", { who: where ?? t("common.theAssistant"), tool: <span className="t3-data">{tool.server ? `${tool.server} · ${tool.name}` : tool.name}</span> })}</p>
      {tool.reason && <p className="t3-faint hint perm-why">{tool.reason}</p>}
      {/* The add-in's delete guard (delete_needs_consent): what the call would also delete, by category. */}
      {tool.deletes && <p className="perm-summary">{t("chat.deletesSummary", { count: tool.deletes.total, list: deleteList(tool.deletes) })} <span className="t3-muted">{t("chat.deletesNote")}</span></p>}
      {issues && <p className="perm-summary">{t("issues.approveAdd", { count: issues.count, titles: issues.titles })}{issues.more > 0 && <span className="t3-muted"> {t("issues.approveMore", { count: issues.more })}</span>}</p>}
      <pre className="t3-data perm-args">{JSON.stringify(tool.args ?? {}, null, 2)}</pre>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_once")}>{t("chat.allowOnce")}</button>
        {/* No autoFocus: Enter in the composer must never approve a tool call. */}
        {/* Destructive, execute, network and other always-ask calls ask every time (9.3): nothing to remember. */}
        {/* A remote caller's (A2A) or a website's request is answered once: nothing is remembered from it. */}
        {offersRemember(tool.risk ?? "write", tool.alwaysAsk) && !tool.remote && !tool.web && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_conversation")}>{t("chat.allowChat")}</button>}
        {offersRemember(tool.risk ?? "write", tool.alwaysAsk) && !tool.remote && !tool.web && inProject && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>{t("chat.allowProject")}</button>}
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>{t("common.deny")}</button>
      </div>
    </section>
  );
}
