import type { AuditAction, AuditFilter, AuditListRow, Project } from "@t3lab/protocol";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { CoreClient } from "../core/client";
import { useAppState } from "../core/appState";
import { shellOpenFolder } from "../core/shell";
import { useCore } from "../core/useCore";
import { formatDateTime, useT, type MessageKey } from "../i18n";
import { ROLE_LABEL } from "./RoleChip";
import { Segmented } from "./Segmented";
import { T3Icon } from "./T3Icon";

/**
 * Settings → Activity (BIM-focus plan T11, RL11): who did what on this PC, for a time range, from
 * `audit.list`; Export writes the same rows as a CSV with `audit.export`. Read on open and on
 * Refresh only, never by a timer.
 */

export type AuditRange = "today" | "7d" | "30d" | "custom";
const RANGES: { id: AuditRange; label: MessageKey }[] = [
  { id: "today", label: "audit.today" },
  { id: "7d", label: "audit.days7" },
  { id: "30d", label: "audit.days30" },
  { id: "custom", label: "audit.custom" },
];

export interface AuditFilters {
  range: AuditRange;
  /** Custom range, local dates as yyyy-mm-dd; both days are included. */
  from: string;
  to: string;
  /** "" for every project. */
  projectId: string;
  includeReads: boolean;
}

/** Rows one list shows; the Core says `truncated` when the range has more. */
export const AUDIT_VIEW_LIMIT = 1000;
const DAY = 86_400_000;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const localDay = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};

export const defaultAuditFilters = (now = new Date()): AuditFilters => ({ range: "7d", from: ymd(new Date(now.getTime() - 7 * DAY)), to: ymd(now), projectId: "", includeReads: false });

/** The Core's filter for the view's filters, or undefined when a custom range is not complete. */
export function auditQuery(f: AuditFilters, now = new Date()): AuditFilter | undefined {
  const q: AuditFilter = { since: "" };
  if (f.range === "today") q.since = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  else if (f.range === "7d") q.since = new Date(now.getTime() - 7 * DAY).toISOString();
  else if (f.range === "30d") q.since = new Date(now.getTime() - 30 * DAY).toISOString();
  else {
    const from = localDay(f.from);
    const to = localDay(f.to);
    if (!from || !to || to < from) return undefined;
    q.since = from.toISOString();
    // The end day is included: up to the next midnight.
    q.until = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1).toISOString();
  }
  if (f.projectId) q.projectId = f.projectId;
  if (f.includeReads) q.includeReads = true;
  return q;
}

export interface AuditLogState {
  filters: AuditFilters;
  rows?: AuditListRow[];
  truncated: boolean;
  loading: boolean;
  error?: string;
  exporting: boolean;
  exported?: { file: string; rows: number };
  exportError?: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The panel's state and its calls to the Core, kept out of React so tests can drive it. */
export class AuditLogModel {
  private s: AuditLogState;
  private listeners = new Set<() => void>();
  private seq = 0;

  constructor(private core: Pick<CoreClient, "call">, private now: () => Date = () => new Date()) {
    this.s = { filters: defaultAuditFilters(now()), truncated: false, loading: false, exporting: false };
  }

  get state(): AuditLogState {
    return this.s;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private set(patch: Partial<AuditLogState>) {
    this.s = { ...this.s, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Reads the rows for the current filters; an older answer never replaces a newer one. */
  async load(): Promise<void> {
    const q = auditQuery(this.s.filters, this.now());
    if (!q) return;
    const seq = ++this.seq;
    this.set({ loading: true, error: undefined });
    try {
      const r = await this.core.call("audit.list", { ...q, limit: AUDIT_VIEW_LIMIT });
      if (seq === this.seq) this.set({ rows: r.rows, truncated: r.truncated, loading: false });
    } catch (e) {
      if (seq === this.seq) this.set({ loading: false, error: message(e) });
    }
  }

  /** Changes the filters and reads again (not while a custom range is incomplete). */
  setFilters(patch: Partial<AuditFilters>): Promise<void> {
    this.set({ filters: { ...this.s.filters, ...patch }, exported: undefined, exportError: undefined });
    return this.load();
  }

  async exportCsv(): Promise<void> {
    const q = auditQuery(this.s.filters, this.now());
    if (!q || this.s.exporting) return;
    this.set({ exporting: true, exported: undefined, exportError: undefined });
    try {
      const r = await this.core.call("audit.export", q);
      this.set({ exporting: false, exported: r });
    } catch (e) {
      this.set({ exporting: false, exportError: message(e) });
    }
  }
}

const ACTION: Record<AuditAction, MessageKey> = {
  tool_call: "audit.actToolCall",
  tool_failed: "audit.actToolFailed",
  approval_allowed: "audit.actApprovalAllowed",
  approval_denied: "audit.actApprovalDenied",
  mode_changed: "audit.actModeChanged",
  changeset_applied: "audit.actChangesetApplied",
  changeset_discarded: "audit.actChangesetDiscarded",
  changeset_refused: "audit.actChangesetRefused",
  consent_given: "audit.actConsentGiven",
  consent_refused: "audit.actConsentRefused",
  delegated: "audit.actDelegated",
  answer_picked: "audit.actAnswerPicked",
  question_answered: "audit.actQuestionAnswered",
  device_action: "audit.actDeviceAction",
  artifact_created: "audit.actArtifactCreated",
  artifact_updated: "audit.actArtifactUpdated",
  artifact_deleted: "audit.actArtifactDeleted",
  artifact_exported: "audit.actArtifactExported",
  schedule_changed: "audit.actScheduleChanged",
  schedule_run: "audit.actScheduleRun",
  question_asked: "audit.actQuestionAsked",
  rules_run: "audit.actRulesRun",
  state_changed: "audit.actStateChanged",
  skill_patched: "audit.actSkillPatched",
  skill_rolled_back: "audit.actSkillRolledBack",
  profile_changed: "audit.actProfileChanged",
  feature_changed: "audit.actFeatureChanged",
  assistant_source_connected: "audit.actAssistantSourceConnected",
  assistant_source_read: "audit.actAssistantSourceRead",
  assistant_card_created: "audit.actAssistantCardCreated",
  assistant_card_state: "audit.actAssistantCardState",
  assistant_cloud_classify: "audit.actAssistantCloudClassify",
  assistant_notify: "audit.actAssistantNotify",
  web_call: "audit.actWebCall",
  web_access: "audit.actWebAccess",
  a2a_call: "audit.actA2aCall",
};

const RESULT: Record<AuditListRow["result"], [string, MessageKey]> = {
  ok: ["t3-status--ok", "audit.resultOk"],
  error: ["t3-status--err", "audit.resultError"],
  denied: ["t3-status--warn", "audit.resultDenied"],
};

export interface AuditLogViewProps {
  state: AuditLogState;
  projects: Pick<Project, "id" | "name">[];
  onFilters: (patch: Partial<AuditFilters>) => void;
  onRefresh: () => void;
  onExport: () => void;
  /** Undefined where the folder cannot be opened (in a browser). */
  onOpenFolder?: (file: string) => void;
  onOpenChat: (conversationId: string, runId?: string) => void;
}

export function AuditLogView({ state: s, projects, onFilters, onRefresh, onExport, onOpenFolder, onOpenChat }: AuditLogViewProps) {
  const t = useT();
  const f = s.filters;
  const badRange = f.range === "custom" && !auditQuery(f);
  // Roles come only with a roles file in the team folder.
  const roles = !!s.rows?.some((r) => r.role);
  return (
    <div className="audit-log">
      <div className="audit-filters" role="group" aria-label={t("audit.filters")}>
        <Segmented label={t("audit.range")}>
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={f.range === r.id} onClick={() => onFilters({ range: r.id })}>{t(r.label)}</button>
          ))}
        </Segmented>
        {f.range === "custom" && (
          <>
            <label className="t3-field audit-date">
              <span className="t3-label">{t("audit.from")}</span>
              <input className="t3-input" type="date" value={f.from} onChange={(e) => onFilters({ from: e.target.value })} />
            </label>
            <label className="t3-field audit-date">
              <span className="t3-label">{t("audit.to")}</span>
              <input className="t3-input" type="date" value={f.to} onChange={(e) => onFilters({ to: e.target.value })} />
            </label>
          </>
        )}
        <select className="t3-select" aria-label={t("audit.project")} value={f.projectId} onChange={(e) => onFilters({ projectId: e.target.value })}>
          <option value="">{t("audit.allProjects")}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <label className="guard-switch">
          <input type="checkbox" checked={f.includeReads} onChange={(e) => onFilters({ includeReads: e.target.checked })} /> {t("audit.includeReads")}
        </label>
        <span className="grow" />
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={s.loading || badRange} onClick={onRefresh}>
          <T3Icon name="mcp-reload" /> {t("common.refresh")}
        </button>
        <button type="button" className="t3-btn t3-btn--sm" disabled={s.exporting || badRange} onClick={onExport}>
          <i className="codicon codicon-export" aria-hidden="true" /> {s.exporting ? t("audit.exporting") : t("audit.export")}
        </button>
      </div>
      {badRange && <p className="hint err" role="alert">{t("audit.badRange")}</p>}
      {s.exported && (
        <p className="hint audit-exported" role="status">
          <span className="t3-data">{t("audit.exported", { count: s.exported.rows, file: s.exported.file })}</span>
          {onOpenFolder && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenFolder(s.exported!.file)}>{t("audit.openFolder")}</button>}
        </p>
      )}
      {s.exportError && <p className="hint err" role="alert">{s.exportError}</p>}
      {s.error && <p className="hint err" role="alert">{s.error}</p>}
      {s.rows && s.rows.length === 0 && <p className="t3-muted hint">{t("audit.empty")}</p>}
      {s.rows && s.rows.length > 0 && (
        <table className="t3-table audit-table">
          <thead>
            <tr>
              <th>{t("audit.time")}</th>
              <th>{t("audit.who")}</th>
              {roles && <th title={t("audit.roleNow")}>{t("audit.role")}</th>}
              <th>{t("audit.action")}</th>
              <th>{t("audit.tool")}</th>
              <th>{t("audit.target")}</th>
              <th>{t("audit.result")}</th>
              <th>{t("audit.chat")}</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r, i) => {
              const [cls, label] = RESULT[r.result];
              return (
                <tr key={i}>
                  <td className="t3-data">{formatDateTime(r.ts)}</td>
                  <td>{r.who.label ?? r.who.id}</td>
                  {roles && <td>{r.role ? t(r.role === "agent" ? "audit.roleAgent" : ROLE_LABEL[r.role]) : ""}</td>}
                  <td title={r.detail}>{t(ACTION[r.action])}</td>
                  <td className="t3-data">{r.tool ?? ""}</td>
                  <td className="t3-data audit-target">{r.target ?? ""}</td>
                  <td><span className={`t3-status ${cls}`}>{t(label)}</span></td>
                  <td>
                    {r.conversationId ? (
                      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("audit.openChat")} onClick={() => onOpenChat(r.conversationId, r.runId)}>
                        {r.chatTitle || t("audit.untitled")}
                      </button>
                    ) : null}
                    {r.projectName && <span className="t3-faint"> {r.projectName}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {s.truncated && s.rows && <p className="t3-faint hint">{t("audit.truncated", { count: s.rows.length })}</p>}
    </div>
  );
}

export function AuditLogPanel() {
  const core = useCore();
  const app = useAppState();
  const model = useMemo(() => new AuditLogModel(core), [core]);
  const state = useSyncExternalStore(model.subscribe, () => model.state);
  useEffect(() => void model.load(), [model]);
  const openFolder = shellOpenFolder();
  return (
    <AuditLogView
      state={state}
      projects={app.projects}
      onFilters={(p) => void model.setFilters(p)}
      onRefresh={() => void model.load()}
      onExport={() => void model.exportCsv()}
      {...(openFolder ? { onOpenFolder: (file: string) => void openFolder(file).catch(() => {}) } : {})}
      onOpenChat={app.openChatAt}
    />
  );
}
