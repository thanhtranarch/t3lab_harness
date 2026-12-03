import { offersRemember, type PermissionDecision, type ToolRisk } from "@t3lab/protocol";
import { handoffTarget, type ThreadTool } from "../core/thread";
import { useT } from "../i18n";
import { riskLabel } from "../i18n/labels";

export function PermissionCard({ tool, onDecide, where, inProject = true }: { tool: Pick<ThreadTool, "server" | "name" | "args"> & { via?: string | { label: string }; risk?: ToolRisk; reason?: string; remote?: { caller: string; agent: string }; alwaysAsk?: boolean }; onDecide: (d: PermissionDecision) => void; where?: string; /** Offer "Always allow in this project" (the desktop, in a chat of a project). */ inProject?: boolean }) {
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
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby="perm-title">
      <div className="perm-head">
        <span className="t3-label">{t("chat.approvalNeeded")}</span>
        <span className="t3-tag">{tool.risk && tool.risk !== "write" ? riskLabel(tool.risk) : t("chat.changesData")}</span>
        {tool.via && <span className="t3-tag tag-via">{t("chat.via", { name: typeof tool.via === "string" ? tool.via : tool.via.label })}</span>}
        {tool.remote && <span className="t3-tag tag-write">{t("chat.remoteCaller", { caller: tool.remote.caller, agent: tool.remote.agent })}</span>}
      </div>
      <p id="perm-title" className="perm-title">{t.rich("chat.wantsToRun", { who: where ?? t("common.theAssistant"), tool: <span className="t3-data">{tool.server ? `${tool.server} · ${tool.name}` : tool.name}</span> })}</p>
      {tool.reason && <p className="t3-faint hint perm-why">{tool.reason}</p>}
      <pre className="t3-data perm-args">{JSON.stringify(tool.args ?? {}, null, 2)}</pre>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_once")}>{t("chat.allowOnce")}</button>
        {/* No autoFocus: Enter in the composer must never approve a tool call. */}
        {/* Destructive, execute, network and other always-ask calls ask every time (9.3): nothing to remember. */}
        {/* A remote caller's request (A2A) is answered once: nothing is remembered from it. */}
        {offersRemember(tool.risk ?? "write", tool.alwaysAsk) && !tool.remote && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_conversation")}>{t("chat.allowChat")}</button>}
        {offersRemember(tool.risk ?? "write", tool.alwaysAsk) && !tool.remote && inProject && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>{t("chat.allowProject")}</button>}
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>{t("common.deny")}</button>
      </div>
    </section>
  );
}
