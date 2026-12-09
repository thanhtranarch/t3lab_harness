import type { Conversation, DeviceScope, Project } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, t } from "../i18n";
import { Segmented } from "../views/Segmented";
import { RemoteTeams, TeamChatPicker } from "./RemoteTeams";

/** The two lists of the Chats tab (agent teams, N04c). */
export type ChatsMode = "chats" | "teams";

const age = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return t("phone.now");
  if (s < 3600) return t("phone.ageMin", { n: Math.floor(s / 60) });
  if (s < 86_400) return t("phone.ageH", { n: Math.floor(s / 3600) });
  return t("phone.ageD", { n: Math.floor(s / 86_400) });
};

/** The chat list on a phone, newest first, with the project of each chat. */
/** onBatch opens the batch runs (the small "Batch" entry). */
/** current: the chat open beside the list (tablets), marked in it. */
/** mode, onMode: Chats or Teams (kept by the app, so the list comes back as it was left). */
export function RemoteChats({ scopes, onOpen, onBatch, current, mode = "chats", onMode }: { scopes: DeviceScope[]; onOpen: (id: string) => void; onBatch?: () => void; current?: string | undefined; mode?: ChatsMode; onMode?: (m: ChatsMode) => void }) {
  const t = useT();
  const core = useCore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [convs, setConvs] = useState<Conversation[]>();
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState<string>();
  const [picking, setPicking] = useState(false);
  const canRead = scopes.includes("read");

  useEffect(() => {
    if (!canRead) return;
    core.call("project.list", {}).then(setProjects, () => {});
    core.call("conversation.list", {}).then(setConvs, (e: Error) => setError(e.message));
  }, [core, canRead]);

  const newChat = async () => {
    setError(undefined);
    try {
      const pid = projectId || projects[0]?.id;
      const c = await core.call("conversation.create", pid ? { projectId: pid } : {});
      onOpen(c.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** "Plan with a team": a planner chat; the proposal shows in it, and accepting needs the saved team it names. */
  const newPlan = async () => {
    setError(undefined);
    try {
      const pid = projectId || projects[0]?.id;
      const r = await core.call("planner.start", pid ? { projectId: pid } : {});
      onOpen(r.conversation.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!canRead) return <main className="remote-page"><p className="t3-muted">{t("phone.noRead")}</p></main>;
  const shown = (convs ?? []).filter((c) => !projectId || c.projectId === projectId);
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "";

  return (
    <main className="remote-page">
      <div className="remote-head">
        <h1 className="t3-title">{t("chat.chats")}</h1>
        <span className="grow" />
        {onBatch && (scopes.includes("send") || scopes.includes("approve")) && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onBatch}>
            <i className="codicon codicon-files" aria-hidden="true" /> {t("phone.batch")}
          </button>
        )}
        {scopes.includes("send") && mode === "chats" && (
          <button className="t3-btn t3-btn--sm" onClick={() => void newChat()}>
            <i className="codicon codicon-add" aria-hidden="true" /> {t("chat.newChat")}
          </button>
        )}
        {scopes.includes("send") && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("planner.phoneNewTitle")} onClick={() => void newPlan()}>
            <i className="codicon codicon-checklist" aria-hidden="true" /> {t("planner.phoneNew")}
          </button>
        )}
        {scopes.includes("send") && (
          <button className={`t3-btn t3-btn--sm${mode === "teams" ? "" : " t3-btn--ghost"}`} title={t("tchat.phoneNewTeamChatTitle")} onClick={() => setPicking(true)}>
            <i className="codicon codicon-organization" aria-hidden="true" /> {t("tchat.phoneNewTeamChat")}
          </button>
        )}
      </div>
      {onMode && (
        <Segmented label={t("tchat.phoneTabs")} className="remote-seg">
          <button type="button" aria-pressed={mode === "chats"} onClick={() => onMode("chats")}>{t("chat.chats")}</button>
          <button type="button" aria-pressed={mode === "teams"} onClick={() => onMode("teams")}>{t("tchat.phoneTeams")}</button>
        </Segmented>
      )}
      {projects.length > 1 && (
        <select className="t3-select remote-filter" aria-label={t("chat.project")} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t("memory.allProjects")}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      {mode === "teams" ? <RemoteTeams scopes={scopes} current={current} projectId={projectId || undefined} onOpen={onOpen} /> : (<>
      {convs && shown.length === 0 && <p className="t3-muted">{t("phone.noChats")}</p>}
      <ul className="remote-list">
        {shown.map((c) => (
          <li key={c.id}>
            <button className="remote-row" aria-current={c.id === current ? "true" : undefined} onClick={() => onOpen(c.id)}>
              <span className="remote-row-title">{c.title}</span>
              <span className="t3-faint remote-row-sub">
                {projectName(c.projectId)}
                <span className="t3-data">{age(c.updatedAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      </>)}
      {picking && <TeamChatPicker projectId={projectId || projects[0]?.id} onOpen={(id) => (onMode?.("teams"), onOpen(id))} onClose={() => setPicking(false)} />}
    </main>
  );
}
