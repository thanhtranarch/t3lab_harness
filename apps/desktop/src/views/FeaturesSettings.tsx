import { FEATURE_GROUPS, FEATURES, type Feature, type FeatureId, type FeatureRow } from "@t3lab/protocol";
import { useState } from "react";
import { useAppState } from "../core/appState";
import { useFeatures } from "../core/features";
import { useT, type MessageKey } from "../i18n";

const GROUP: Record<(typeof FEATURE_GROUPS)[number], MessageKey> = {
  assistant: "features.groupAssistant", sources: "features.groupSources", automation: "features.groupAutomation", agents: "features.groupAgents",
  connect: "features.groupConnect", models: "features.groupModels", advanced: "features.groupAdvanced",
};

const NAME: Record<FeatureId, MessageKey> = {
  assistant: "features.assistant",
  "assistant.brief": "features.brief",
  "assistant.calendar": "features.calendar",
  "assistant.team": "features.team",
  "assistant.week": "features.week",
  "assistant.quickAdd": "features.quickAdd",
  "assistant.helpers": "features.helpers",
  "assistant.ask": "features.ask",
  "assistant.updates": "features.updates",
  "assistant.inboxCards": "features.inboxCards",
  "assistant.phoneToday": "features.phoneToday",
  "assistant.push": "features.push",
  "assistant.source.folder": "features.srcFolder",
  "assistant.source.issue": "features.srcIssue",
  "assistant.source.check": "features.srcCheck",
  "assistant.source.changeset": "features.srcChangeset",
  "assistant.source.outlook": "features.srcOutlook",
  "assistant.source.teams": "features.srcTeams",
  "assistant.source.planner": "features.srcPlanner",
  "assistant.source.acc": "features.srcAcc",
  "assistant.source.mcp": "features.srcMcp",
  "assistant.source.excel": "features.srcExcel",
  "assistant.source.zalo": "features.srcZalo",
  "assistant.source.whatsapp": "features.srcWhatsapp",
  "assistant.source.manual": "features.srcManual",
  "assistant.source.transcript": "features.srcTranscript",
  schedules: "features.schedules",
  learning: "features.learning",
  batch: "features.batch",
  agentTeams: "features.agentTeams",
  externalAgents: "features.externalAgents",
  desktopControl: "features.desktopControl",
  userTools: "features.userTools",
  codeMode: "features.codeMode",
  webConnector: "features.webConnector",
  phones: "features.phones",
  teamSync: "features.teamSync",
  teamsPosts: "features.teamsPosts",
  cli: "features.cli",
  localModel: "features.localModel",
  knowledgePacks: "features.knowledgePacks",
  artifacts: "features.artifacts",
  artifactScripts: "features.artifactScripts",
  a2a: "features.a2a",
  groupChat: "features.groupChat",
  router: "features.router",
  vectorMap: "features.vectorMap",
};

const ROLE: Record<NonNullable<FeatureRow["minRole"]>, MessageKey> = { viewer: "team.roleViewer", member: "team.roleMember", lead: "team.roleLead", owner: "team.roleOwner" };

/**
 * These switches still live in this browser (Labs, artifact scripts): a switch here would change
 * nothing on screen, so the row links to the one that works. FT09 moves them into the Core.
 */
const KEPT_ELSEWHERE: Partial<Record<FeatureId, string>> = { artifactScripts: "artifacts", a2a: "labs", groupChat: "labs", router: "labs", vectorMap: "labs" };

export interface FeaturesViewProps {
  rows: FeatureRow[];
  busy?: FeatureId;
  error?: string;
  onTurn: (id: FeatureId, on: boolean) => void;
  /** Opens a section of Settings, or (`connections`) of Connections. */
  onOpen: (section: string, view?: "connections") => void;
}

export function FeaturesView({ rows, busy, error, onTurn, onOpen }: FeaturesViewProps) {
  const t = useT();
  const byId = new Map(rows.map((r) => [r.id, r]));

  const reason = (f: Feature, r: FeatureRow) => {
    if (r.lockedBy === "policy") return t("policy.managed");
    if (r.lockedBy === "role") return r.minRole ? t("features.roleOnly", { role: t(ROLE[r.minRole]) }) : t("features.teamOff");
    if (r.lockedBy === "parent") return f.needs ? t("features.needs", { name: t(NAME[f.needs]) }) : null;
    if (r.lockedBy === "project") return t("features.projectOff");
    return null;
  };

  const row = (f: Feature) => {
    const r = byId.get(f.id);
    if (!r) return null;
    const name = t(NAME[f.id]);
    const why = reason(f, r);
    const elsewhere = KEPT_ELSEWHERE[f.id];
    const section = elsewhere ?? f.settings[0];
    const panel = f.panels[0];
    return (
      <li key={f.id} data-feature={f.id}>
        <div className={f.needs ? "feature-row feature-row--sub" : "feature-row"}>
          <span className="feature-name">{name}</span>
          {why && <span className="t3-tag">{why}</span>}
          {r.lockedBy === "policy" && r.contact && <span className="t3-muted hint">{t("policy.contact", { contact: r.contact })}</span>}
          {(section || panel) && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-label={t("features.settingsOf", { name })}
              onClick={() => (section ? onOpen(section) : onOpen(panel!, "connections"))}>{t("features.settings")}</button>
          )}
          {!elsewhere && (
            <button type="button" className="t3-switch" role="switch" aria-checked={r.on} aria-label={name} disabled={!!r.lockedBy || busy === f.id} onClick={() => onTurn(f.id, !r.on)} />
          )}
        </div>
      </li>
    );
  };

  return (
    <>
      <p className="t3-muted hint feature-lead">{t("features.lead")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      {FEATURE_GROUPS.map((group) => {
        // Parts and sources sit under their parent, not in a group of their own.
        const top = FEATURES.filter((f) => f.group === group && !f.needs);
        if (!top.length) return null;
        return (
          <section key={group}>
            <h2 className="t3-title section">{t(GROUP[group])}</h2>
            <ul className="feature-list">
              {top.map((parent) => {
                const children = FEATURES.filter((f) => f.needs === parent.id);
                return [
                  row(parent),
                  ...children.filter((f) => f.group !== "sources").map(row),
                  children.some((f) => f.group === "sources") && <li key={`${parent.id}-sources`} className="t3-label feature-sources">{t(GROUP.sources)}</li>,
                  ...children.filter((f) => f.group === "sources").map(row),
                ];
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** Settings → Features (FT04): every function has one switch, held by the Core. */
export function FeaturesSettings({ go }: { go: (section: string) => void }) {
  const t = useT();
  const { setView } = useAppState();
  const { rows, error, turn } = useFeatures();
  const [busy, setBusy] = useState<FeatureId>();
  const [refused, setRefused] = useState<string>();
  if (!rows) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-faint hint">{t("common.loading")}</p>;
  const onTurn = (id: FeatureId, on: boolean) => {
    setBusy(id);
    setRefused(undefined);
    void turn(id, on).catch((e: Error) => setRefused(e.message)).finally(() => setBusy(undefined));
  };
  const onOpen = (section: string, view?: "connections") => {
    if (!view) return go(section);
    location.hash = section;
    setView(view);
  };
  return <FeaturesView rows={rows} {...(busy ? { busy } : {})} {...(refused ? { error: refused } : {})} onTurn={onTurn} onOpen={onOpen} />;
}
