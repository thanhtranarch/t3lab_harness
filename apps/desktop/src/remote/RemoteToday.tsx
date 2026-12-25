/**
 * The phone's Today tab (roadmap/ab-bim-assistant.md AB.2.6 and AB.2.10, cards BA17, BA36, BA44):
 * the morning brief (Listen reads it with the phone's own speech), a channel picker per project
 * and zone, tasks grouped by Needs you / This week / Later with a status ring, swipe right (or Done)
 * to finish, Snooze, and an "Add a task" bar where the keyboard's microphone dictates. Push needs
 * a secure context and the user's tap; a push carries counts only.
 */
import type { AssistantBrief, AssistantCard, AssistantTaskCard, DeviceScope } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFeatures } from "../core/features";
import { useCore } from "../core/useCore";
import { FeatureOff } from "../views/FeatureGate";
import { useLang, useT, type MessageKey } from "../i18n";
import { pushSupported, sharedText, subscribePush } from "./pwa";

type Group = "needs" | "week" | "later";
const GROUP_KEY: Record<Group, MessageKey> = { needs: "phoneToday.needs", week: "phoneToday.week", later: "phoneToday.later" };

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Which group a task belongs to: needs you (overdue, due today, proposed, follow-up), this week, or later. */
export function phoneGroup(c: AssistantTaskCard, today: string): Group {
  if (c.state === "proposed") return "needs";
  if (c.due && c.due.date <= today) return "needs";
  if (c.assignee?.followUp && c.assignee.followUp <= today) return "needs";
  if (c.due && c.due.date <= addDays(today, 6)) return "week";
  return "later";
}

/** The channel of a card: its project, and its zone when it has one ("Everything" shows all). */
export function channelOf(c: AssistantCard): string {
  return `${c.projectId ?? "none"}|${c.zone?.value ?? ""}`;
}

export interface RemoteTodayViewProps {
  brief: AssistantBrief;
  cards: AssistantTaskCard[];
  projects: { id: string; name: string }[];
  today: string;
  scopes: readonly DeviceScope[];
  channel: string;
  onChannel: (c: string) => void;
  onAct: (card: AssistantTaskCard, action: "accept" | "done" | "tomorrow") => void;
  onAdd?: (projectId: string, text: string) => Promise<void>;
  onListen?: () => void;
  push?: { supported: boolean; on: boolean; allowed: boolean; onEnable: () => void };
  initialText?: string;
  busy?: string;
  error?: string;
  /** Parts switched off on the PC (FT08): one quiet line where each was. */
  off?: { brief?: boolean; quickAdd?: boolean };
}

/** Pure props, so tests render it without a Core. */
export function RemoteTodayView(p: RemoteTodayViewProps) {
  const t = useT();
  const [text, setText] = useState(p.initialText ?? "");
  const [project, setProject] = useState(p.projects[0]?.id ?? "");
  useEffect(() => { if (!project && p.projects[0]) setProject(p.projects[0].id); }, [p.projects, project]);
  const channels = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of p.cards) {
      const key = channelOf(c);
      if (seen.has(key)) continue;
      const name = p.projects.find((x) => x.id === c.projectId)?.name ?? t("phoneToday.noProject");
      seen.set(key, c.zone ? `#${c.zone.value}` + ` (${name})` : name);
    }
    return [...seen.entries()];
  }, [p.cards, p.projects, t]);
  const shown = p.channel ? p.cards.filter((c) => channelOf(c) === p.channel) : p.cards;
  const groups: Group[] = ["needs", "week", "later"];
  const canApprove = p.scopes.includes("approve");
  const canSend = p.scopes.includes("send");
  const n = p.brief.counts.needsYou;
  return (
    <div className="remote-today">
      <section className="remote-brief t3-card" aria-label={t("phoneToday.brief")}>
        {p.off?.brief ? <p className="t3-faint hint">{t("features.partOff", { name: t("features.brief") })}</p> : (
          <>
            <p className="remote-brief-head">{n ? t("phoneToday.needYou", { count: n }) : t("phoneToday.nothing")}</p>
            <p className="t3-faint hint">{t("phoneToday.counts", { due: p.brief.counts.dueToday, overdue: p.brief.counts.overdue })}</p>
          </>
        )}
        <div className="remote-brief-actions">
          {p.onListen && !p.off?.brief && <button type="button" className="t3-btn t3-btn--sm" onClick={p.onListen}>{t("phoneToday.listen")}</button>}
          {p.push && p.push.allowed && !p.push.on && (
            p.push.supported
              ? <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={p.push.onEnable}>{t("phoneToday.pushOn")}</button>
              : <span className="t3-faint hint">{t("phoneToday.pushNeedsHttps")}</span>
          )}
          {p.push?.on && <span className="t3-faint hint">{t("phoneToday.pushIsOn")}</span>}
        </div>
      </section>
      <label className="remote-channel">
        <span className="sr-only">{t("phoneToday.channel")}</span>
        <select value={p.channel} aria-label={t("phoneToday.channel")} onChange={(e) => p.onChannel(e.target.value)}>
          <option value="">{t("phoneToday.everything")}</option>
          {channels.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      {p.error && <p className="hint err" role="alert">{p.error}</p>}
      {groups.map((g) => {
        const list = shown.filter((c) => phoneGroup(c, p.today) === g);
        if (!list.length) return null;
        return (
          <section key={g} className="remote-today-group" aria-label={t(GROUP_KEY[g])}>
            <h2 className="t3-label">{t(GROUP_KEY[g])} <span className="t3-data t3-faint">{list.length}</span></h2>
            <ul>
              {list.map((c) => <TaskRow key={c.id} card={c} today={p.today} busy={p.busy === c.id} canApprove={canApprove} onAct={p.onAct} />)}
            </ul>
          </section>
        );
      })}
      {!shown.length && <p className="t3-muted hint">{t("phoneToday.empty")}</p>}
      {canSend && p.off?.quickAdd && <p className="t3-faint hint">{t("features.partOff", { name: t("features.quickAdd") })}</p>}
      {canSend && !p.off?.quickAdd && p.onAdd && (
        <form className="remote-add" onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || !project) return;
          void p.onAdd!(project, text).then(() => setText(""));
        }}>
          {p.projects.length > 1 && (
            <select value={project} aria-label={t("phoneToday.project")} onChange={(e) => setProject(e.target.value)}>
              {p.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <input className="t3-input" value={text} placeholder={t("phoneToday.addPh")} aria-label={t("phoneToday.add")} enterKeyHint="send" onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!text.trim() || !project}>{t("phoneToday.add")}</button>
        </form>
      )}
    </div>
  );
}

/** A row: status ring, title, why; swipe right to finish (with the approve scope), or the buttons. */
function TaskRow({ card, today, busy, canApprove, onAct }: { card: AssistantTaskCard; today: string; busy: boolean; canApprove: boolean; onAct: RemoteTodayViewProps["onAct"] }) {
  const t = useT();
  const start = useRef<number>();
  const ring = card.state === "proposed" ? "new" : card.state === "in_progress" ? "progress" : card.due && card.due.date < today ? "late" : "open";
  return (
    <li
      className="remote-task" data-ring={ring}
      onTouchStart={(e) => { start.current = e.touches[0]?.clientX; }}
      onTouchEnd={(e) => {
        const x = e.changedTouches[0]?.clientX;
        if (canApprove && start.current !== undefined && x !== undefined && x - start.current > 80) onAct(card, "done");
        start.current = undefined;
      }}
    >
      <span className="remote-ring" aria-hidden="true" />
      <span className="remote-task-text">
        <span className="remote-task-title">{card.title}</span>
        {card.rankWhy?.[0] && <span className="t3-faint hint">{card.rankWhy[0]}</span>}
      </span>
      {canApprove && (
        <span className="remote-task-actions">
          {card.state === "proposed" && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAct(card, "accept")}>{t("phoneToday.accept")}</button>}
          <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAct(card, "done")}>{t("phoneToday.done")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onAct(card, "tomorrow")}>{t("phoneToday.tomorrow")}</button>
        </span>
      )}
    </li>
  );
}

/** The container: reads Today from the PC, and again when a card changes. */
export function RemoteToday({ scopes }: { scopes: readonly DeviceScope[] }) {
  const core = useCore();
  const t = useT();
  const lang = useLang();
  const [data, setData] = useState<{ brief: AssistantBrief; cards: AssistantCard[]; projects: { id: string; name: string }[] }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [channel, setChannel] = useState("");
  const [push, setPush] = useState<{ allowed: boolean; on: boolean; key?: string }>({ allowed: false, on: false });
  const [shared] = useState(() => sharedText(location.search));
  const features = useFeatures().rows;
  const row = (id: string) => features?.find((r) => r.id === id && !r.on);
  const todayOff = row("assistant.phoneToday");
  const load = useCallback(() => {
    core.call("assistant.phone.today", {}).then((d) => { setData(d); setError(undefined); }, (e: Error) => setError(e.message));
  }, [core]);
  useEffect(load, [load]);
  useEffect(() => core.onAssistant(() => load()), [core, load]);
  useEffect(() => {
    core.call("assistant.push.key", {}).then((k) => setPush((p) => ({ ...p, allowed: k.allowed, key: k.publicKey })), () => {});
    if (shared) history.replaceState(null, "", location.pathname + location.hash);
  }, [core, shared]);
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (todayOff) return <FeatureOff row={todayOff} />;
  if (!data) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-muted hint">{t("common.loading")}</p>;
  const cards = data.cards.filter((c): c is AssistantTaskCard => c.kind === "task");
  return (
    <RemoteTodayView
      brief={data.brief} cards={cards} projects={data.projects} today={todayStr} scopes={scopes} channel={channel} onChannel={setChannel}
      off={{ brief: !!row("assistant.brief"), quickAdd: !!row("assistant.quickAdd") }}
      {...(busy ? { busy } : {})} {...(error ? { error } : {})} {...(shared ? { initialText: shared } : {})}
      onAct={(c, action) => {
        setBusy(c.id);
        core.call("assistant.phone.act", { id: c.id, action }).then(load, (e: Error) => setError(e.message)).finally(() => setBusy(undefined));
      }}
      onAdd={async (projectId, text) => {
        await core.call("assistant.phone.add", { projectId, text, source: "manual" });
        load();
      }}
      {...("speechSynthesis" in window ? {
        onListen: () => {
          const lines = [data.brief.counts.needsYou ? t("phoneToday.needYou", { count: data.brief.counts.needsYou }) : t("phoneToday.nothing"), ...data.brief.top.map((x, i) => `${i + 1}. ${x.title}.`)];
          const u = new SpeechSynthesisUtterance(lines.join(" "));
          u.lang = lang === "vi" ? "vi-VN" : "en-US";
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
        },
      } : {})}
      push={{
        supported: pushSupported(), on: push.on, allowed: push.allowed,
        onEnable: () => {
          if (!push.key) return;
          void subscribePush(push.key)
            .then((sub) => core.call("assistant.push.subscribe", { ...sub, lang }))
            .then(() => setPush((p) => ({ ...p, on: true })), (e: Error) => setError(e.message));
        },
      }}
    />
  );
}
