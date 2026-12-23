import type { Recipe, RecipeDraft, RecipeInfo, RecipeInputValue, ToolRisk } from "@t3lab/protocol";
import { RECIPE_INPUT_NAME } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { fitValues, recentFirst, rememberedInputs, rememberInputs } from "../core/recipeMemory";
import { useCoreData } from "../core/coreData";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { Info } from "./Sections";
import { ChooseProject, Missing } from "./Fixes";

const RISK_KEY: Record<ToolRisk, MessageKey> = {
  read: "labels.riskRead",
  write: "labels.riskWrite",
  network: "labels.riskNetwork",
  execute: "labels.riskExecute",
  destructive: "labels.riskDestructive",
};

/**
 * "Save as recipe" under a run: the script that ran, its text values to tick as inputs, the tools it
 * pins and its risk. Only the user's press saves (the agent has no way to save a recipe).
 */
export function SaveRecipeDialog({ conversationId, callId, onSaved, onCancel }: { conversationId: string; callId: string; onSaved: (r: Recipe) => void; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const [draft, setDraft] = useState<RecipeDraft>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  /** Ticked literal → input name. */
  const [params, setParams] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    core.call("recipe.draft", { conversationId, callId }).then((d) => {
      if (!live) return;
      setDraft(d);
      setTitle(d.title);
    }, (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [core, conversationId, callId]);

  const names = Object.values(params);
  const badName = names.some((n) => !RECIPE_INPUT_NAME.test(n)) || new Set(names).size !== names.length;
  const toggle = (value: string, name: string) =>
    setParams((p) => {
      const next = { ...p };
      if (value in next) delete next[value];
      else next[value] = name;
      return next;
    });
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await core.call("recipe.save", {
        conversationId, callId, title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        params: Object.entries(params).map(([value, name]) => ({ value, name })),
      });
      onSaved(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("recipes.saveTitle")}>
      <span className="t3-label">{t("recipes.saveTitle")}</span>
      <Info text={t("recipes.saveHint")} />
      {draft && (
        <>
          <label className="t3-field">
            <span className="t3-label">{t("recipes.name")}</span>
            <input className="t3-input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="t3-field">
            <span className="t3-label">{t("recipes.description")}</span>
            <input className="t3-input" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <fieldset className="hub-agents">
            <legend className="t3-label">{t("recipes.inputs")}</legend>
            {draft.candidates.length === 0 ? <p className="t3-faint hint">{t("recipes.noCandidates")}</p> : (
              <>
                <Info text={t("recipes.inputsHint")} />
                {draft.candidates.map((c) => (
                  <div key={c.value} className="agent-check">
                    <input type="checkbox" aria-label={c.value} checked={c.value in params} onChange={() => toggle(c.value, c.suggestedName)} />
                    <span className="t3-data">{JSON.stringify(c.value)}</span>
                    <span className="t3-faint">{t("recipes.used", { count: c.count })}</span>
                    {c.value in params && (
                      <input className="t3-input t3-data" aria-label={t("recipes.inputName", { value: c.value })} maxLength={40} value={params[c.value]}
                        aria-invalid={!RECIPE_INPUT_NAME.test(params[c.value] ?? "")} onChange={(e) => setParams((p) => ({ ...p, [c.value]: e.target.value }))} />
                    )}
                  </div>
                ))}
              </>
            )}
          </fieldset>
          <p className="t3-faint hint">{draft.tools.length ? t("recipes.tools", { list: draft.tools.join(", ") }) : t("recipes.noTools")}</p>
          <p className="t3-faint hint">{t("recipes.risk", { risk: t(RISK_KEY[draft.risk]) })}</p>
          {draft.missing.length > 0 && <p className="hint err" role="alert">{t("recipes.missing", { list: draft.missing.join(", ") })}</p>}
          <details>
            <summary className="t3-faint">{t("recipes.script")}</summary>
            <pre className="t3-data">{draft.script}</pre>
          </details>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!draft || busy || !title.trim() || badName || draft.missing.length > 0} onClick={() => void save()}>{t("recipes.save")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** The form for one recipe's inputs: text, number or yes / no, with the saved values filled in. */
function initialValues(r: RecipeInfo): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, p] of Object.entries(r.inputs.properties)) out[name] = p.default === undefined ? "" : String(p.default);
  return out;
}

/** The values to send: empty optional fields are left out so the recipe uses its defaults. */
export function recipeValues(r: RecipeInfo, form: Record<string, string>): Record<string, RecipeInputValue> {
  const out: Record<string, RecipeInputValue> = {};
  for (const [name, p] of Object.entries(r.inputs.properties)) {
    const v = form[name] ?? "";
    if (v === "") continue;
    out[name] = p.type === "boolean" ? v === "true" : p.type === "number" && Number.isFinite(Number(v)) ? Number(v) : v;
  }
  return out;
}

/** What "Run again" fills the form with: the recipe of a run and, when its events say them, its inputs. */
export interface RecipeSeed {
  recipeId: string;
  inputs?: Record<string, unknown>;
}

/**
 * `/recipe` and "Run again": pick a recipe of the project, fill its inputs, run it without a model.
 * Nothing runs until Run is pressed. The last inputs of each recipe are offered again.
 */
export function RecipeRunDialog({ projectId, seed, onRun, onCancel }: { projectId: string | undefined; seed?: RecipeSeed; onRun: (r: RecipeInfo, inputs: Record<string, RecipeInputValue>) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const list = useCoreData("recipe.list", projectId ? { projectId } : undefined);
  const recipes = recentFirst(projectId ?? "", list.data ?? []);
  const [picked, setPicked] = useState(seed?.recipeId ?? "");
  const seedGone = !!seed && !!list.data && recipes.length > 0 && !recipes.some((x) => x.id === seed.recipeId);
  const r = recipes.find((x) => x.id === picked) ?? recipes[0];
  const [form, setForm] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!r) return;
    const again = seed?.recipeId === r.id && seed.inputs ? fitValues(r, seed.inputs) : rememberedInputs(projectId ?? "", r);
    setForm({ ...initialValues(r), ...again });
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const required = new Set(r?.inputs.required ?? []);
  const missing = r ? Object.keys(r.inputs.properties).some((n) => required.has(n) && !(form[n] ?? "").trim()) : true;
  const run = async () => {
    if (!r) return;
    setBusy(true);
    setError(undefined);
    try {
      const values = recipeValues(r, form);
      await onRun(r, values);
      if (projectId) rememberInputs(projectId, r, values);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="t3-card remember hub-dialog" role="dialog" aria-label={t("recipes.runTitle")}>
      <span className="t3-label">{t("recipes.runTitle")}</span>
      {!projectId ? <Missing text={t("recipes.noProject")}><ChooseProject /></Missing> : list.loading && !list.data ? <p className="t3-faint">{t("common.loading")}</p> : recipes.length === 0 ? (
        <p className="t3-muted">{list.error ?? t("recipes.none")}</p>
      ) : r && (
        <>
          <Info text={t("recipes.runHint")} />
          {seedGone && <p className="hint warn" role="alert">{t("recipes.gone")}</p>}
          <label className="t3-field">
            <span className="t3-label">{t("recipes.pick")}</span>
            <select className="t3-select" value={r.id} onChange={(e) => setPicked(e.target.value)}>
              {recipes.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </select>
          </label>
          {r.description && <p className="t3-faint hint">{r.description}</p>}
          <p className="t3-faint hint">{t("recipes.risk", { risk: t(RISK_KEY[r.risk]) })}</p>
          {Object.keys(r.inputs.properties).length === 0 ? <p className="t3-faint hint">{t("recipes.noInputs")}</p> : Object.entries(r.inputs.properties).map(([name, p]) => (
            <label key={name} className="t3-field">
              <span className="t3-label">{p.title ?? name}</span>
              {p.type === "boolean" ? (
                <select className="t3-select" value={form[name] ?? ""} onChange={(e) => setForm((f) => ({ ...f, [name]: e.target.value }))}>
                  {!required.has(name) && <option value="" />}
                  <option value="true">{t("recipes.yes")}</option>
                  <option value="false">{t("recipes.no")}</option>
                </select>
              ) : (
                <input className="t3-input" inputMode={p.type === "number" ? "decimal" : undefined} value={form[name] ?? ""}
                  aria-invalid={required.has(name) && !(form[name] ?? "").trim()} onChange={(e) => setForm((f) => ({ ...f, [name]: e.target.value }))} />
              )}
              {p.description && <span className="t3-faint hint">{p.description}</span>}
            </label>
          ))}
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!r || busy || missing} onClick={() => void run()}>{t("recipes.run")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}
