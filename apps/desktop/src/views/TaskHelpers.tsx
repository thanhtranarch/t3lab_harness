/**
 * A task's helpers in Today (roadmap/ab-bim-assistant.md AB.2.7 and AB.2.9, cards BA39, BA42, BA43):
 * Context (folders, files, RFIs, threads, model changes and links, each with why it was picked),
 * Missing info (what the task needs and who to ask, with a question to copy) and Specs (the spec
 * clause first, then approved vendors' products, never a price). Read-only, links only: nothing is
 * sent, and Attach only adds links to the task.
 */
import type { AssistantContextItem, AssistantSpecMatch, AssistantWhoToAsk } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { useLang, useT, type MessageKey } from "../i18n";

const KIND_KEY: Record<AssistantContextItem["kind"], MessageKey> = {
  folder: "helpers.kindFolder", file: "helpers.kindFile", rfi: "helpers.kindRfi", thread: "helpers.kindThread", model: "helpers.kindModel", link: "helpers.kindLink",
};

const copy = (text: string) => navigator.clipboard?.writeText(text).catch(() => undefined);

export function ContextList({ items, pinned, busy, onPin, onRemove, onAttach }: { items: AssistantContextItem[]; pinned: string[]; busy?: boolean; onPin: (ref: string) => void; onRemove: (ref: string) => void; onAttach: (x: AssistantContextItem) => void }) {
  const t = useT();
  if (!items.length) return <p className="t3-muted hint">{t("helpers.noContext")}</p>;
  return (
    <ul className="task-helpers-list">
      {items.map((x) => (
        <li key={x.ref}>
          <span className="t3-tag">{t(KIND_KEY[x.kind])}</span>
          <span className="task-helpers-text">
            <span>{x.title}</span>
            <span className="t3-faint hint">{x.why.join("; ")}</span>
          </span>
          <span className="task-helpers-actions">
            {!pinned.includes(x.ref) && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onPin(x.ref)}>{t("helpers.pin")}</button>}
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onRemove(x.ref)}>{t("helpers.remove")}</button>
            <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAttach(x)}>{t("helpers.attach")}</button>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function WhoToAskPanel({ data, busy, onAnswer }: { data: AssistantWhoToAsk; busy?: boolean; onAnswer: (person: string, text: string) => void }) {
  const t = useT();
  const [person, setPerson] = useState(data.people[0]?.name ?? "");
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState<string>();
  return (
    <div className="task-helpers-who">
      {data.missing.needs.length > 0
        ? <p>{t("helpers.needs", { list: data.missing.needs.map((n) => n.label).join(", ") })}</p>
        : <p className="t3-muted hint">{t("helpers.nothingMissing")}</p>}
      {data.missing.openQuestions > 0 && <p className="t3-faint hint">{t("helpers.openQuestions", { count: data.missing.openQuestions })}</p>}
      {data.people.length === 0 ? <p className="t3-muted hint">{t("helpers.noPeople")}</p> : (
        <ul className="task-helpers-list">
          {data.people.map((p) => (
            <li key={p.name}>
              <span className="task-helpers-text"><span>{p.name}{p.external && <span className="t3-faint"> {t("helpers.external")}</span>}</span><span className="t3-faint hint">{p.why}</span></span>
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => { void copy(p.draft)?.then(() => setCopied(p.name)); }}>{t(copied === p.name ? "asstTeam.copied" : "helpers.copyQuestion", { name: p.name })}</button>
            </li>
          ))}
        </ul>
      )}
      <form className="today-inline" onSubmit={(e) => { e.preventDefault(); if (person.trim() && answer.trim()) { onAnswer(person.trim(), answer.trim()); setAnswer(""); } }}>
        <input className="t3-input" value={person} aria-label={t("helpers.answerFrom")} placeholder={t("helpers.answerFrom")} onChange={(e) => setPerson(e.target.value)} />
        <input className="t3-input" value={answer} aria-label={t("helpers.answer")} placeholder={t("helpers.answerPh")} onChange={(e) => setAnswer(e.target.value)} />
        <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !person.trim() || !answer.trim()}>{t("helpers.writeAnswer")}</button>
      </form>
      <p className="t3-faint hint">{t("asstTeam.nothingSent")}</p>
    </div>
  );
}

export function SpecsPanel({ matches, busy, onAttach }: { matches: AssistantSpecMatch[]; busy?: boolean; onAttach: (label: string, link: string) => void }) {
  const t = useT();
  const [copied, setCopied] = useState<number>();
  if (!matches.length) return <p className="t3-muted hint">{t("helpers.noSpecs")}</p>;
  return (
    <div className="task-helpers-specs">
      {matches.map((m, i) => (
        <section key={m.mention.product} aria-label={m.mention.product}>
          <p><b>{m.mention.product}</b>{m.mention.values.length > 0 && <span className="t3-data"> {m.mention.values.join(", ")}</span>}</p>
          {m.clauses[0] ? (
            <p>{t("helpers.clause", { section: m.clauses[0].section, clause: m.clauses[0].clause, text: m.clauses[0].text })}</p>
          ) : <p className="t3-muted hint">{t("helpers.noClause")}</p>}
          {m.products.length > 0 ? (
            <ul className="task-helpers-list">
              {m.products.map((p) => (
                <li key={`${p.vendor}-${p.model}`}>
                  <span className="task-helpers-text">
                    <span>{p.vendor} {p.model}</span>
                    {p.fits.length > 0 && <span className="t3-faint hint">{t("helpers.fits", { list: p.fits.join(", ") })}</span>}
                    {p.check.length > 0 && <span className="hint">{p.check.join("; ")}</span>}
                  </span>
                  {p.datasheet && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAttach(`${p.vendor} ${p.model}`, p.datasheet!)}>{t("helpers.attach")}</button>}
                </li>
              ))}
            </ul>
          ) : <p className="t3-faint hint">{t("helpers.noVendors")}</p>}
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { void copy(m.draft)?.then(() => setCopied(i)); }}>{t(copied === i ? "asstTeam.copied" : "helpers.copySubmittal")}</button>
        </section>
      ))}
      <p className="t3-faint hint">{t("helpers.approvedOnly")}</p>
    </div>
  );
}

/** The three helpers of a task card, loaded when opened. */
export function TaskHelpers({ cardId, onChanged }: { cardId: string; onChanged: () => void }) {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const [open, setOpen] = useState<{ ctx?: boolean; who?: boolean; specs?: boolean }>({});
  const ctx = useCoreData("assistant.context", open.ctx ? { id: cardId } : undefined);
  const who = useCoreData("assistant.whoToAsk", open.who ? { id: cardId, lang } : undefined);
  const specs = useCoreData("assistant.specs", open.specs ? { id: cardId, lang } : undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const run = (f: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setErr(undefined);
    f().then(() => { after?.(); onChanged(); }, (e: unknown) => setErr(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const edit = (ref: string, action: "pin" | "remove") => run(() => core.call("assistant.contextEdit", { id: cardId, ref, action }).then((r) => ctx.set(r)));
  const attach = (label: string, link: string) => run(() => core.call("assistant.attach", { id: cardId, items: [{ label, link }] }));
  return (
    <div className="task-helpers">
      {err && <p className="hint err" role="alert">{err}</p>}
      <details onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen((s) => ({ ...s, ctx: s.ctx || o })); }}>
        <summary className="t3-label">{t("helpers.context")}</summary>
        {ctx.data ? <ContextList items={ctx.data.items} pinned={ctx.data.pinned} busy={busy} onPin={(r) => edit(r, "pin")} onRemove={(r) => edit(r, "remove")} onAttach={(x) => attach(x.title, x.ref)} /> : ctx.error ? <p className="hint err">{ctx.error}</p> : open.ctx ? <p className="t3-muted hint">{t("common.loading")}</p> : null}
      </details>
      <details onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen((s) => ({ ...s, who: s.who || o })); }}>
        <summary className="t3-label">{t("helpers.missing")}</summary>
        {who.data ? <WhoToAskPanel data={who.data} busy={busy} onAnswer={(person, text) => run(() => core.call("assistant.answer", { id: cardId, person, text }), () => void who.refresh())} /> : who.error ? <p className="hint err">{who.error}</p> : open.who ? <p className="t3-muted hint">{t("common.loading")}</p> : null}
      </details>
      <details onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen((s) => ({ ...s, specs: s.specs || o })); }}>
        <summary className="t3-label">{t("helpers.specs")}</summary>
        {specs.data ? <SpecsPanel matches={specs.data.matches} busy={busy} onAttach={attach} /> : specs.error ? <p className="hint err">{specs.error}</p> : open.specs ? <p className="t3-muted hint">{t("common.loading")}</p> : null}
      </details>
    </div>
  );
}
