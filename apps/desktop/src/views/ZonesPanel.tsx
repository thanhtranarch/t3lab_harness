/**
 * Zones in the Models tab (roadmap/ab-bim-assistant.md AB.3, cards BA10 and BA11): the project's zone
 * tree from the project file, "Propose zones" (read-only reads of Revit levels, scope boxes and
 * worksets, and the folder names), an editable tree, Save (the only write: into the project file),
 * and the zone map with a click that filters Today.
 */
import type { AssistantZoneNode, AssistantZoneProposal, AssistantZonesBlock } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { useCoreData } from "../core/coreData";
import { focusTodayZone } from "../core/todayFocus";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ZoneMapGrid } from "./ZoneMap";
import { Info } from "./Sections";
import { ChooseProject, Missing } from "./Fixes";

const splitAliases = (s: string) => s.split(",").map((a) => a.trim()).filter(Boolean);

/** Changes one node of a tree by id; returns a new tree. `null` removes the node. */
export function editNode(tree: AssistantZoneNode[], id: string, fn: (n: AssistantZoneNode) => AssistantZoneNode | null): AssistantZoneNode[] {
  const out: AssistantZoneNode[] = [];
  for (const n of tree) {
    if (n.id === id) {
      const next = fn(n);
      if (next) out.push(next);
      continue;
    }
    out.push(n.children ? { ...n, children: editNode(n.children, id, fn) } : n);
  }
  return out;
}

function NodeRow({ node, depth, notes, onEdit }: { node: AssistantZoneNode; depth: number; notes: Map<string, string>; onEdit: (id: string, fn: (n: AssistantZoneNode) => AssistantZoneNode | null) => void }) {
  const t = useT();
  return (
    <>
      <li className="zones-node" data-depth={depth}>
        <span className="t3-data t3-faint zones-id">{node.id}</span>
        <input className="t3-input" aria-label={t("zones.name", { id: node.id })} value={node.name} maxLength={100} onChange={(e) => onEdit(node.id, (n) => ({ ...n, name: e.target.value }))} />
        <input
          className="t3-input zones-aliases"
          aria-label={t("zones.aliases", { id: node.id })}
          placeholder={t("zones.aliasesPh")}
          value={(node.aliases ?? []).join(", ")}
          onChange={(e) => onEdit(node.id, (n) => {
            const a = splitAliases(e.target.value);
            const { aliases: _drop, ...rest } = n;
            return a.length ? { ...rest, aliases: a } : rest;
          })}
        />
        {node.level && <span className="t3-tag">{node.level}</span>}
        {node.scopeBox && <span className="t3-faint">{t("zones.scopeBox", { name: node.scopeBox })}</span>}
        {notes.get(node.id) && <span className="t3-faint zones-why">{notes.get(node.id)}</span>}
        <button type="button" className="t3-icon-btn" title={t("zones.remove", { name: node.name })} aria-label={t("zones.remove", { name: node.name })} onClick={() => onEdit(node.id, () => null)}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </li>
      {node.children?.map((c) => <NodeRow key={c.id} node={c} depth={depth + 1} notes={notes} onEdit={onEdit} />)}
    </>
  );
}

export interface ZonesEditorProps {
  zones: AssistantZonesBlock;
  notes?: { id: string; reason: string }[];
  dirty: boolean;
  busy?: boolean;
  onChange(z: AssistantZonesBlock): void;
  onSave(): void;
  onDiscard(): void;
}

/** The editable tree. Nothing is written until Save. */
export function ZonesEditor(p: ZonesEditorProps) {
  const t = useT();
  const notes = new Map((p.notes ?? []).map((n) => [n.id, n.reason]));
  const edit = (id: string, fn: (n: AssistantZoneNode) => AssistantZoneNode | null) => p.onChange({ ...p.zones, tree: editNode(p.zones.tree, id, fn) });
  return (
    <div className="zones-editor">
      {p.zones.tree.length === 0 ? <p className="t3-muted">{t("zones.empty")}</p> : (
        <ul className="zones-tree" aria-label={t("zones.tree")}>
          {p.zones.tree.map((n) => <NodeRow key={n.id} node={n} depth={1} notes={notes} onEdit={edit} />)}
        </ul>
      )}
      {p.zones.disciplines.length > 0 && (
        <p className="zones-discs">
          <span className="t3-label">{t("zones.disciplines")}</span>{" "}
          {p.zones.disciplines.map((d) => <span key={d} className="t3-tag" title={notes.get(`discipline:${d}`)}>{d.toUpperCase()}</span>)}
        </p>
      )}
      {p.dirty && (
        <div className="zones-actions">
          <p className="hint">{t("zones.unsaved")}</p>
          <button type="button" className="t3-btn t3-btn--sm" disabled={p.busy} onClick={p.onDiscard}>{t("zones.discard")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={p.busy} onClick={p.onSave}>{t("zones.save")}</button>
        </div>
      )}
    </div>
  );
}

export function ZonesPanel({ projectId, hasFolder }: { projectId: string; hasFolder: boolean }) {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const saved = useCoreData("assistant.zones.get", { projectId });
  const map = useCoreData("assistant.zoneMap", { projectId });
  const [draft, setDraft] = useState<AssistantZonesBlock>();
  const [proposal, setProposal] = useState<AssistantZoneProposal>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    setDraft(undefined);
    setProposal(undefined);
    setNotice(undefined);
  }, [projectId]);

  const fail = (e: unknown) => setNotice({ text: e instanceof Error ? e.message : String(e), error: true });
  const propose = () => {
    setBusy(true);
    setNotice(undefined);
    core.call("assistant.zones.propose", { projectId }).then((p) => {
      setProposal(p);
      setDraft(p.zones);
      setNotice({ text: p.added.length || p.addedDisciplines.length ? t("zones.proposed", { zones: p.added.length, disciplines: p.addedDisciplines.length }) : t("zones.nothingNew") });
      if (p.revitNote) setNotice((n) => ({ text: `${n?.text ?? ""} ${t("zones.revitNote", { note: p.revitNote! })}`.trim() }));
    }, fail).finally(() => setBusy(false));
  };
  const save = () => {
    if (!draft) return;
    setBusy(true);
    core.call("assistant.zones.save", { projectId, zones: draft }).then((r) => {
      saved.set({ zones: r.zones, status: "ok" });
      setDraft(undefined);
      setProposal(undefined);
      setNotice({ text: r.warnings.length ? t("zones.savedWarnings", { warnings: r.warnings.join("; ") }) : t("zones.saved") });
      void map.refresh();
    }, fail).finally(() => setBusy(false));
  };

  const shown = draft ?? saved.data?.zones;
  return (
    <div className="zones-panel">
      <section className="today-sect" aria-label={t("zones.title")}>
        <h2 className="t3-label today-sect-head">{t("zones.title")}<Info text={t("zones.lead")} /></h2>
        <div className="zones-actions">
          <button type="button" className="t3-btn t3-btn--sm" disabled={busy || !hasFolder} onClick={propose}>{t(busy ? "zones.reading" : "zones.propose")}</button>
          {!hasFolder && <Missing text={t("zones.noFolder")}><ChooseProject /></Missing>}
        </div>
        {notice && <p className={`hint${notice.error ? " err" : ""}`} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
        {saved.error && <p className="hint err" role="alert">{saved.error}</p>}
        {saved.data?.status === "error" && <p className="hint err">{t("zones.fileError")}</p>}
        {shown && (
          <ZonesEditor
            zones={shown}
            {...(proposal ? { notes: proposal.notes } : {})}
            dirty={!!draft}
            busy={busy}
            onChange={setDraft}
            onSave={save}
            onDiscard={() => { setDraft(undefined); setProposal(undefined); setNotice(undefined); }}
          />
        )}
      </section>
      <section className="today-sect" aria-label={t("zones.mapTitle")}>
        <h2 className="t3-label today-sect-head">{t("zones.mapTitle")}<Info text={t("zones.mapLead")} /></h2>
        {map.data ? <ZoneMapGrid map={map.data} onPick={(zone) => { focusTodayZone(zone); app.setView("today"); }} /> : map.data === null ? <p className="t3-muted">{t("zones.mapNoZones")}</p> : null}
      </section>
    </div>
  );
}
