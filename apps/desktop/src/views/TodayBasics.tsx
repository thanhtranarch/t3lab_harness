/**
 * Today's task basics (roadmap/ab-bim-assistant.md AB.2.4, cards BA33 and BA18): quick add (type,
 * dictate with the keyboard's own microphone, or paste a Zalo / WhatsApp message), snooze, assign
 * with a follow-up date, and the calendar strip of the next 14 days. Nothing here sends a message:
 * an assignment is a note on the card.
 */
import { ASSISTANT_ADD_SOURCES, ASSISTANT_SNOOZE_PRESETS, type AssistantAddSource, type AssistantAssignPreview, type AssistantBrief, type AssistantCalendarDay, type AssistantDigestRow, type AssistantCard, type AssistantSnoozePreset, type AssistantTaskCard } from "@t3lab/protocol";
import { useEffect, useState, type DragEvent } from "react";
import { onTodayAdd, peekTodayAdd } from "../core/todayFocus";
import { formatDate, formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { GoTo } from "./Fixes";

/** The quiet line where a part that is switched off was (FT08). `here`: off in the project's file (FT11), which Settings → Features does not change. */
export function PartOff({ name, here }: { name: MessageKey; here?: boolean }) {
  const t = useT();
  if (here) return <p className="t3-faint hint">{t("features.partOffHere", { name: t(name) })}</p>;
  return <p className="t3-faint hint">{t("features.partOff", { name: t(name) })} <GoTo view="settings" section="features">{t("features.openPage")}</GoTo></p>;
}

/** One quiet line for all the parts of a page that are switched off; `here`: off in the project's file. */
export function PartsOff({ names, here }: { names: readonly MessageKey[]; here?: boolean }) {
  const t = useT();
  if (!names.length) return null;
  const list = names.map((n) => t(n)).join(", ");
  if (here) return <p className="t3-faint hint">{t("features.partsOffHere", { names: list })}</p>;
  return <p className="t3-faint hint">{t("features.partsOff", { names: list })} <GoTo view="settings" section="features">{t("features.openPage")}</GoTo></p>;
}

const SOURCE_KEY: Record<AssistantAddSource, MessageKey> = { manual: "today.addTyped", "zalo-shared": "today.addZalo", "whatsapp-shared": "today.addWhatsapp" };
const SNOOZE_KEY: Record<AssistantSnoozePreset, MessageKey> = { later_today: "today.snoozeLater", tomorrow: "today.snoozeTomorrow", next_week: "today.snoozeNextWeek" };

/** Quick add: the first line is the title. On a phone, the keyboard's microphone dictates (no speech model of ours). */
export function QuickAdd({ onAdd, onImport, onTranscript, onPreview, onAssign }: {
  onAdd: (text: string, source: AssistantAddSource) => Promise<void>;
  onImport?: (name: string, text: string) => Promise<void>;
  /** A meeting transcript, picked or dropped on the box (CN11). */
  onTranscript?: (file: File) => Promise<void>;
  /** "@Minh … by Fri": read into a preview first (BA38). */
  onPreview?: (text: string) => Promise<AssistantAssignPreview | null>;
  onAssign?: (text: string) => Promise<void>;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [source, setSource] = useState<AssistantAddSource>(() => peekTodayAdd() ?? "manual");
  useEffect(() => onTodayAdd(setSource), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [preview, setPreview] = useState<AssistantAssignPreview | null>();
  const assigning = !!onPreview && !!onAssign && source === "manual" && looksLikeAssign(text);
  const submit = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr(undefined);
    try {
      if (assigning) {
        setPreview(await onPreview!(text));
        return;
      }
      await onAdd(text, source);
      setText("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const transcript = (f: File | undefined) => {
    if (!f || !onTranscript || busy) return;
    setErr(undefined);
    if (!/\.(vtt|docx)$/i.test(f.name)) return setErr(t("today.transcriptType"));
    setBusy(true);
    void onTranscript(f).catch((x: unknown) => setErr(x instanceof Error ? x.message : String(x))).finally(() => setBusy(false));
  };
  return (
    <form className="today-add t3-card" aria-label={t("today.addTitle")} onSubmit={(e) => { e.preventDefault(); void submit(); }}
      {...(onTranscript ? {
        onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); },
        onDrop: (e: DragEvent) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); transcript(e.dataTransfer.files[0]); },
      } : {})}>
      <textarea
        className="t3-input" rows={2} value={text} placeholder={t("today.addPh")} aria-label={t("today.addTitle")} disabled={busy}
        onChange={(e) => { setText(e.target.value); setPreview(undefined); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
      />
      <div className="today-add-row">
        <select className="t3-select" aria-label={t("today.addFrom")} value={source} disabled={busy} onChange={(e) => setSource(e.target.value as AssistantAddSource)}>
          {ASSISTANT_ADD_SOURCES.map((s) => <option key={s} value={s}>{t(SOURCE_KEY[s])}</option>)}
        </select>
        {onTranscript && (
          <label className="today-inline-label" title={t("today.transcriptDrop")}>
            <span className="t3-btn t3-btn--sm">{t("today.transcript")}</span>
            <input type="file" accept=".vtt,.docx" className="sr-only" disabled={busy} aria-label={t("today.transcript")} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; transcript(f); }} />
          </label>
        )}
        <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !text.trim()}>{t(assigning ? "asstTeam.preview" : "today.add")}</button>
      </div>
      {assigning && preview === undefined && <p className="t3-faint hint">{t("asstTeam.assignHint")}</p>}
      {assigning && preview === null && <p className="hint">{t("asstTeam.noPreview")}</p>}
      {assigning && preview && (
        <AssignPreviewBox
          preview={preview} busy={busy}
          onAssign={() => {
            setBusy(true);
            setErr(undefined);
            void onAssign!(text).then(() => { setText(""); setPreview(undefined); }, (x: unknown) => setErr(x instanceof Error ? x.message : String(x))).finally(() => setBusy(false));
          }}
          onCancel={() => setPreview(undefined)}
        />
      )}
      {source === "zalo-shared" && <p className="t3-faint hint">{t("today.addZaloHint")}</p>}
      {source === "whatsapp-shared" && <p className="t3-faint hint">{t("today.addWhatsappHint")}</p>}
      {source === "whatsapp-shared" && onImport && (
        <label className="today-inline-label">
          <span className="t3-btn t3-btn--sm">{t("today.importChat")}</span>
          <input
            type="file" accept=".txt,text/plain" className="sr-only" disabled={busy} aria-label={t("today.importChat")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setBusy(true);
              setErr(undefined);
              void f.text().then((txt) => onImport(f.name, txt)).catch((x: unknown) => setErr(x instanceof Error ? x.message : String(x))).finally(() => setBusy(false));
            }}
          />
        </label>
      )}
      {err && <p className="hint err" role="alert">{err}</p>}
    </form>
  );
}

/** "@name", "giao cho", "nhờ" or "assign to" at the start: a task for someone (BA38). */
export function looksLikeAssign(text: string): boolean {
  return /^\s*(?:@\p{L}|(?:giao cho|nhờ|assign to)\s)/iu.test(text);
}

/** WhatsApp's own click-to-chat link: the text is filled in, the person picks the chat and presses Send there. */
export const whatsappLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** The task preview of "@name task by date": nothing is created until Assign, nothing is sent (BA38). */
export function AssignPreviewBox({ preview: p, busy, onAssign, onCancel }: { preview: AssistantAssignPreview; busy?: boolean; onAssign: () => void; onCancel: () => void }) {
  const t = useT();
  const lang = useLang();
  const [copied, setCopied] = useState(false);
  return (
    <div className="today-preview" role="group" aria-label={t("asstTeam.previewTitle")}>
      <dl className="today-preview-list">
        <dt className="t3-label">{t("asstTeam.for")}</dt><dd>{p.assignee}{!p.known && <span className="t3-faint"> {t("asstTeam.unknownPerson")}</span>}</dd>
        <dt className="t3-label">{t("asstTeam.task")}</dt><dd>{p.title}</dd>
        {(p.zoneLabel ?? p.zone ?? p.package) && <><dt className="t3-label">{t("asstTeam.where")}</dt><dd>{p.zoneLabel ?? p.zone ?? p.package}{p.discipline ? `, ${p.discipline.toUpperCase()}` : ""}</dd></>}
        {p.due && <><dt className="t3-label">{t("asstTeam.due")}</dt><dd>{formatDate(`${p.due}T12:00:00`, lang, { weekday: "short", day: "numeric", month: "short" })}</dd></>}
        {p.refs.length > 0 && <><dt className="t3-label">{t("asstTeam.refs")}</dt><dd className="t3-data">{p.refs.join(", ")}</dd></>}
      </dl>
      <div className="today-add-row">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onAssign}>{t("asstTeam.assign")}</button>
        <button type="button" className="t3-btn t3-btn--sm" onClick={() => { void navigator.clipboard?.writeText(p.draft).then(() => setCopied(true)); }}>{t(copied ? "asstTeam.copied" : "asstTeam.copyDraft")}</button>
        <a className="t3-btn t3-btn--sm" href={whatsappLink(p.draft)} target="_blank" rel="noopener noreferrer">{t("asstTeam.openWhatsapp")}</a>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
      <p className="t3-faint hint">{t("asstTeam.nothingSent")}</p>
    </div>
  );
}

/** The snooze choices of a task card, and Wake when it is snoozed. */
export function SnoozeMenu({ card, busy, onSnooze, onClose }: { card: AssistantTaskCard; busy?: boolean; onSnooze: (preset: AssistantSnoozePreset | null) => void; onClose: () => void }) {
  const t = useT();
  return (
    <div className="today-inline" role="group" aria-label={t("today.snooze")}>
      {ASSISTANT_SNOOZE_PRESETS.map((p) => (
        <button key={p} type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onSnooze(p)}>{t(SNOOZE_KEY[p])}</button>
      ))}
      {card.snoozedUntil && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onSnooze(null)}>{t("today.wake")}</button>}
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
    </div>
  );
}

/** Assign: a name from the project's people (or any name) and an optional follow-up date. Sends nothing. */
export function AssignForm({ card, people, busy, onAssign, onClose }: { card: AssistantTaskCard; people: readonly string[]; busy?: boolean; onAssign: (name: string | null, followUp?: string) => void; onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState(card.assignee?.name ?? "");
  const [followUp, setFollowUp] = useState(card.assignee?.followUp ?? "");
  const list = `assign-people-${card.id}`;
  return (
    <form className="today-inline" aria-label={t("today.assign")} onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAssign(name.trim(), followUp || undefined); }}>
      <input className="t3-input" list={list} value={name} maxLength={100} placeholder={t("today.assignPh")} aria-label={t("today.assignName")} onChange={(e) => setName(e.target.value)} />
      <datalist id={list}>{people.map((p) => <option key={p} value={p} />)}</datalist>
      <label className="today-inline-label">
        <span className="t3-faint">{t("today.followUp")}</span>
        <input className="t3-input t3-data" type="date" value={followUp} aria-label={t("today.followUp")} onChange={(e) => setFollowUp(e.target.value)} />
      </label>
      <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !name.trim()}>{t("today.assignSave")}</button>
      {card.assignee && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onAssign(null)}>{t("today.unassign")}</button>}
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
      <p className="t3-faint hint">{t("today.assignHint")}</p>
    </form>
  );
}

/** Who and when, on the card. */
export function TaskNotes({ card }: { card: AssistantTaskCard }) {
  const t = useT();
  const lang = useLang();
  return (
    <>
      {card.assignee && (
        <span className="t3-tag today-assignee">
          {t("today.assignedTo", { name: card.assignee.name })}
          {card.assignee.followUp && <> {t("today.followUpOn", { date: formatDate(`${card.assignee.followUp}T12:00:00`, lang, { day: "numeric", month: "short" }) })}</>}
          {card.assignee.ack && <> {t(card.assignee.ack === "accepted" ? "asstTeam.ackAccepted" : card.assignee.ack === "declined" ? "asstTeam.ackDeclined" : "asstTeam.ackSent")}</>}
        </span>
      )}
      {card.snoozedUntil && Date.parse(card.snoozedUntil) > Date.now() && <span className="t3-muted">{t("today.snoozedUntil", { when: formatDateTime(card.snoozedUntil, lang) })}</span>}
    </>
  );
}

/** The next 14 days: meetings, milestones and due cards, each with the cards it needs. */
export function CalendarStrip({ days, cards, today, onOpen }: { days: readonly AssistantCalendarDay[]; cards: readonly AssistantCard[]; today: string; onOpen: (card: AssistantCard) => void }) {
  const t = useT();
  const lang = useLang();
  if (!days.length) return null;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const kind: Record<string, MessageKey> = { meeting: "today.calMeeting", milestone: "today.calMilestone", due: "today.calDue" };
  return (
    <section className="today-cal" aria-label={t("today.calTitle")}>
      <h2 className="today-group-head"><span className="t3-label">{t("today.calTitle")}</span><span className="today-group-rule" aria-hidden="true" /></h2>
      <ol className="today-cal-days">
        {days.map((d) => (
          <li key={d.date} className="today-cal-day t3-card" data-today={d.date === today || undefined}>
            <span className="t3-label">{d.date === today ? t("today.calToday") : formatDate(`${d.date}T12:00:00`, lang, { weekday: "short", day: "numeric", month: "short" })}</span>
            <ul>
              {d.items.map((i, n) => {
                const first = i.cardIds.map((id) => byId.get(id)).find(Boolean);
                return (
                  <li key={n} className="today-cal-item" data-kind={i.kind}>
                    <span className="t3-faint">{t(kind[i.kind]!)}</span>{" "}
                    {i.start && <time className="t3-data" dateTime={i.start}>{formatDate(i.start, lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</time>}{" "}
                    {first ? <button type="button" className="today-card-title" onClick={() => onOpen(first)}>{i.title}</button> : <span>{i.title}</span>}
                    {i.cardIds.length > 0 && i.kind !== "due" && <span className="t3-data t3-faint"> {t("today.calCards", { count: i.cardIds.length })}</span>}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The morning brief in one line, and the weekly zone digest (BA17). */
export function BriefLine({ brief, digest }: { brief: AssistantBrief; digest?: readonly AssistantDigestRow[] }) {
  const t = useT();
  const n = brief.counts.needsYou;
  return (
    <section className="today-brief t3-card" aria-label={t("phoneToday.brief")}>
      <p><b>{n ? t("phoneToday.needYou", { count: n }) : t("phoneToday.nothing")}</b> <span className="t3-faint">{t("phoneToday.counts", { due: brief.counts.dueToday, overdue: brief.counts.overdue })}</span></p>
      {digest && digest.length > 0 && (
        <details>
          <summary className="t3-label">{t("today.digest")}</summary>
          <table className="t3-table today-digest">
            <thead><tr><th>{t("today.digestZone")}</th><th>{t("today.digestOpen")}</th><th>{t("today.digestOverdue")}</th><th>{t("today.digestDone")}</th><th>{t("today.digestNew")}</th></tr></thead>
            <tbody>
              {digest.map((r) => (
                <tr key={r.zoneId ?? ""}><td>{r.zoneId ? r.label : t("today.unsorted")}</td><td className="t3-data">{r.open}</td><td className="t3-data">{r.overdue}</td><td className="t3-data">{r.done}</td><td className="t3-data">{r.added}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
