/**
 * Builder → Disciplines (BIM focus plan, T09): the discipline profiles of the office (ARC, CNS,
 * MEP, Prefab by default). The BIM manager edits a profile's text, its Revit categories, skills and
 * the read-only switch, and makes one agent per discipline on one provider account and one model
 * from that account's live list. The Core keeps the profiles in disciplines.json and saves the
 * agents as presets `preset-disc-<id>` (disciplines.makeAgents); this panel only edits them.
 */
import { BUILTIN_DISCIPLINES, DisciplineProfileSchema, type DisciplineProfile, type ModelInfo, type ProviderAccount, type Skill } from "@t3lab/protocol";
import { useState } from "react";
import type { CoreClient } from "../core/client";
import { readCacheFor, useCoreData } from "../core/coreData";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { AccountModelFields, useProviderModels } from "./AgentPresetsPanel";
import { DisciplineBadge } from "./DisciplineBadge";
import { SkeletonRows } from "./ViewSkeleton";
import { Dot } from "./Dots";

/** The edit form's draft: a profile with its categories as the comma list the user types. */
export type DisciplineDraft = DisciplineProfile & { categoriesText: string };

export const draftOfProfile = (p: DisciplineProfile): DisciplineDraft => ({
  ...p, categories: [...p.categories], skills: [...p.skills], checks: [...p.checks], hosts: [...p.hosts], categoriesText: p.categories.join(", "),
});

/**
 * Every skill is ticked by default: a profile with no skills, or a built-in one whose skills were
 * never changed, opens with all of them. A list the user saved stays as it is.
 */
export function withDefaultSkills(p: DisciplineProfile, all: Pick<Skill, "slug">[] | undefined): DisciplineProfile {
  if (!all?.length) return p;
  const builtin = BUILTIN_DISCIPLINES.find((b) => b.id === p.id);
  const untouched = p.skills.length === 0 || (!!builtin && builtin.skills.length === p.skills.length && builtin.skills.every((x) => p.skills.includes(x)));
  return untouched ? { ...p, skills: [...new Set(all.map((s) => s.slug))] } : p;
}

/** "Doors, Walls ,, Doors" → ["Doors", "Walls"]. */
export const splitCategories = (text: string): string[] => [...new Set(text.split(",").map((x) => x.trim()).filter(Boolean))];

/** The profile the Core takes, or the first problem with the draft. */
export function profileFromDraft(d: DisciplineDraft): { profile: DisciplineProfile } | { error: string } {
  const { categoriesText, ...rest } = d;
  const parsed = DisciplineProfileSchema.safeParse({ ...rest, name: d.name.trim(), description: d.description.trim(), categories: splitCategories(categoriesText) });
  if (!parsed.success) return { error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  return { profile: parsed.data };
}

type Caller = Pick<CoreClient, "call">;

/** Saves the draft (disciplines.save) and returns the saved profile. */
export async function saveDiscipline(core: Caller, d: DisciplineDraft): Promise<DisciplineProfile> {
  const r = profileFromDraft(d);
  if ("error" in r) throw new Error(r.error);
  return core.call("disciplines.save", { profile: r.profile });
}

/** "Make agents" needs profiles, an account and a model from its live list. */
export const canMakeAgents = (o: { ids: string[]; accountId: string; model: string }): boolean => o.ids.length > 0 && !!o.accountId && !!o.model;

const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

/** One row per profile: the code badge, the name, how many skills and checks, read only. */
export function DisciplineList({ profiles, busy, onEdit, onRemove }: { profiles: DisciplineProfile[]; busy?: boolean; onEdit: (p: DisciplineProfile) => void; onRemove: (p: DisciplineProfile) => void }) {
  const t = useT();
  return (
    <ul className="pipeline-list">
      {profiles.map((p) => (
        <li key={p.id} className="pipeline-item">
          <div className="pipeline-head">
            <DisciplineBadge code={p.code} name={p.name} />
            <b>{p.name}</b>
            <span className="t3-faint t3-data">{t("disciplines.skillCount", { count: p.skills.length })}<Dot />{t("disciplines.checkCount", { count: p.checks.length })}</span>
            {p.readOnly && <span className="t3-faint">{t("disciplines.readOnlyTag")}</span>}
            <span className="grow" />
            <button className="t3-icon-btn" title={t("disciplines.editProfile", { name: p.name })} aria-label={t("disciplines.editProfile", { name: p.name })} disabled={busy} onClick={() => onEdit(p)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
            <button className="t3-icon-btn" title={t("disciplines.removeProfile", { name: p.name })} aria-label={t("disciplines.removeProfile", { name: p.name })} disabled={busy} onClick={() => onRemove(p)}><i className="codicon codicon-trash" aria-hidden="true" /></button>
          </div>
          {p.description && <span className="t3-muted">{p.description}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The edit form: name, description, instructions, categories, skills, read only. */
export function DisciplineForm({ draft, set, skills, saving, error, onSave, onCancel }: {
  draft: DisciplineDraft;
  set: (p: Partial<DisciplineDraft>) => void;
  /** skills.list; undefined while it loads. */
  skills: Skill[] | undefined;
  saving?: boolean;
  error?: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  // One entry per slug (a project skill may share its slug with a built-in one), then the slugs
  // the profile names that no skill has (kept, shown as not found).
  const slugs = [...new Map((skills ?? []).map((s) => [s.slug, s] as const)).values()];
  const unknown = draft.skills.filter((s) => skills && !slugs.some((x) => x.slug === s));
  return (
    <div className="t3-card preset-wizard" role="group" aria-label={t("disciplines.editProfile", { name: draft.name || draft.code })}>
      <div className="pipeline-head">
        <DisciplineBadge code={draft.code} name={draft.name} />
        <b>{draft.name || draft.id}</b>
      </div>
      <div className="preset-step">
        <label className="t3-field">
          <span className="t3-label">{t("disciplines.name")}</span>
          <input className="t3-input" maxLength={60} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("disciplines.description")}</span>
          <input className="t3-input" maxLength={300} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("disciplines.instructions")}</span>
          <textarea className="t3-textarea" rows={8} maxLength={8_000} value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("disciplines.categories")}</span>
          <input className="t3-input" value={draft.categoriesText} onChange={(e) => set({ categoriesText: e.target.value })} />
        </label>
        <p className="t3-faint hint">{t("disciplines.categoriesHint")}</p>
        <fieldset className="preset-choice">
          <legend className="t3-label">{t("disciplines.skills")}</legend>
          {!skills ? <p role="status">{t("common.loading")}</p> : slugs.length === 0 && unknown.length === 0 ? <p className="t3-muted">{t("disciplines.noSkills")}</p> : (
            <div className="preset-tools">
              {slugs.map((s) => (
                <label key={s.slug} title={s.description}>
                  <input type="checkbox" checked={draft.skills.includes(s.slug)} onChange={() => set({ skills: toggle(draft.skills, s.slug) })} />
                  <span className="t3-data">{s.slug}</span>
                </label>
              ))}
              {unknown.map((slug) => (
                <label key={slug}>
                  <input type="checkbox" checked onChange={() => set({ skills: toggle(draft.skills, slug) })} />
                  <span className="t3-data t3-faint">{t("disciplines.skillMissing", { slug })}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <label className="preset-choice">
          <input type="checkbox" checked={draft.readOnly} onChange={(e) => set({ readOnly: e.target.checked })} /> {t("disciplines.readOnly")}
        </label>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={saving || !draft.name.trim()} onClick={onSave}>{t("disciplines.save")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={saving} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** One account and one model from its live list, then "Make agents" for every profile. */
export function MakeAgentsForm({ count, accountId, model, accounts, models, modelsError, busy, status, error, onAccount, onModel, onMake }: {
  count: number;
  accountId: string;
  model: string;
  accounts: ProviderAccount[];
  models: ModelInfo[] | undefined;
  modelsError?: string;
  busy?: boolean;
  status?: string;
  error?: string;
  onAccount: (accountId: string) => void;
  onModel: (model: string) => void;
  onMake: () => void;
}) {
  const t = useT();
  const ok = count > 0 && !!accountId && !!model;
  return (
    <section className="t3-card preset-wizard" aria-label={t("disciplines.makeTitle")}>
      <span className="t3-label">{t("disciplines.makeTitle")}</span>
      <p className="t3-muted">{t("disciplines.makeLead")}</p>
      <div className="preset-row">
        <AccountModelFields accountId={accountId} model={model} accounts={accounts} models={models} {...(modelsError ? { modelsError } : {})} onAccount={onAccount} onModel={onModel} />
      </div>
      {modelsError && <p className="hint err" role="alert">{modelsError}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      {status && <p className="t3-faint hint" role="status">{status}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !ok} title={ok ? undefined : t("disciplines.needModel")} onClick={onMake}>
          {busy ? t("disciplines.making") : t("disciplines.make", { count })}
        </button>
      </div>
    </section>
  );
}

/** "Reset to built-in", which asks first. */
export function ResetProfiles({ asking, busy, onAsk, onConfirm, onCancel }: { asking: boolean; busy?: boolean; onAsk: () => void; onConfirm: () => void; onCancel: () => void }) {
  const t = useT();
  if (!asking) return <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onAsk}>{t("disciplines.reset")}</button>;
  return (
    <div className="agent-notice agent-notice--row" role="alertdialog" aria-label={t("disciplines.reset")}>
      <p>{t("disciplines.resetAsk")}</p>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onConfirm}>{t("disciplines.resetYes")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

const NO_ACCOUNTS: ProviderAccount[] = [];

export function DisciplinesPanel() {
  const t = useT();
  const core = useCore();
  const list = useCoreData("disciplines.list", {});
  const profiles = list.data;
  const accounts = useCoreData("providers.list", {}).data ?? NO_ACCOUNTS;
  const skills = useCoreData("skills.list", {}).data;
  const [editing, setEditing] = useState<DisciplineDraft>();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [model, setModel] = useState("");
  const [made, setMade] = useState<string>();
  const [makeError, setMakeError] = useState<string>();
  const live = useProviderModels(accountId);
  const error = actionError ?? list.error;

  const act = async (fn: () => Promise<void>, onError: (m: string) => void) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!editing) return;
    setFormError(undefined);
    void act(async () => {
      const saved = await saveDiscipline(core, editing);
      list.set((prev) => (prev ?? []).some((p) => p.id === saved.id) ? (prev ?? []).map((p) => (p.id === saved.id ? saved : p)) : [...(prev ?? []), saved]);
      setEditing(undefined);
    }, setFormError);
  };
  const remove = (p: DisciplineProfile) => {
    setActionError(undefined);
    void act(async () => {
      await core.call("disciplines.remove", { id: p.id });
      list.set((prev) => (prev ?? []).filter((x) => x.id !== p.id));
    }, setActionError);
  };
  const reset = () => {
    setActionError(undefined);
    void act(async () => {
      list.set(await core.call("disciplines.reset", {}));
      setEditing(undefined);
      setAsking(false);
    }, setActionError);
  };
  const ids = (profiles ?? []).map((p) => p.id);
  const make = () => {
    if (!canMakeAgents({ ids, accountId, model })) return setMakeError(t("disciplines.needModel"));
    setMakeError(undefined);
    setMade(undefined);
    void act(async () => {
      const presets = await core.call("disciplines.makeAgents", { ids, accountId, model });
      setMade(t("disciplines.made", { count: presets.length }));
      // Builder → Agents and the chat's agent list show the new agents at once.
      const cache = readCacheFor(core);
      void cache.fetch("agentPresets.list", {}, { force: true }).catch(() => {});
      void cache.fetch("agents.list", {}, { force: true }).catch(() => {});
    }, setMakeError);
  };

  return (
    <section className="hub2-panel" aria-label={t("disciplines.title")}>
      {error && <p className="hint err" role="alert">{error}</p>}
      {!profiles ? !error && <SkeletonRows rows={4} /> : profiles.length === 0 ? <p className="t3-muted">{t("disciplines.none")}</p> : (
        <DisciplineList profiles={profiles} busy={busy || !!editing} onEdit={(p) => { setFormError(undefined); setEditing(draftOfProfile(withDefaultSkills(p, skills))); }} onRemove={remove} />
      )}
      {editing && (
        <DisciplineForm key={editing.id} draft={editing} set={(p) => setEditing((d) => (d ? { ...d, ...p } : d))} skills={skills} saving={busy} {...(formError ? { error: formError } : {})}
          onSave={save} onCancel={() => setEditing(undefined)} />
      )}
      {profiles && (
        <MakeAgentsForm count={ids.length} accountId={accountId} model={model} accounts={accounts} models={live.models} {...(live.error ? { modelsError: live.error } : {})}
          busy={busy} {...(made ? { status: made } : {})} {...(makeError ? { error: makeError } : {})}
          onAccount={(a) => { setAccountId(a); setModel(""); setMade(undefined); }} onModel={(m) => { setModel(m); setMade(undefined); }} onMake={make} />
      )}
      <ResetProfiles asking={asking} busy={busy} onAsk={() => setAsking(true)} onConfirm={reset} onCancel={() => setAsking(false)} />
    </section>
  );
}
