/**
 * Connections → WhatsApp, Zalo (roadmap/ai-one-click-connect.md, card CN10). Neither has an official
 * free API for a personal account, so there is no sign-in: each row says so and offers what a person
 * can do by hand. Paste opens Today's quick add, Share is the phone app's share target (BA18), the
 * chat import reads WhatsApp's own "Export chat" file (BA40), and "Open in WhatsApp" is the wa.me
 * link of FS15: the person picks the chat and presses Send there.
 */
import type { AssistantAddSource } from "@t3lab/protocol";
import { useContext, useState } from "react";
import { AppStateContext } from "../core/appState";
import { focusTodayAdd } from "../core/todayFocus";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ChooseProject, GoTo } from "./Fixes";
import { anchorId } from "./Sections";
import { whatsappLink } from "./TodayBasics";

export function ChatAppsPanel() {
  const t = useT();
  const core = useCore();
  const app = useContext(AppStateContext);
  const projectId = app?.projectId || undefined;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>();

  const paste = (source: AssistantAddSource) => {
    focusTodayAdd(source);
    app?.setView("today");
  };
  const importChat = (file: File) => {
    if (!projectId) return;
    setBusy(true);
    setNote(undefined);
    void file.text()
      .then((text) => core.call("assistant.import", { projectId, source: "whatsapp-shared", name: file.name, text }))
      .then((r) => setNote({ text: t("today.imported", { kept: r.kept, messages: r.messages, signals: r.signals }) }))
      .catch((e: unknown) => setNote({ text: e instanceof Error ? e.message : String(e), error: true }))
      .finally(() => setBusy(false));
  };
  const buttons = (source: AssistantAddSource) => (
    <>
      <button type="button" className="t3-btn t3-btn--sm" onClick={() => paste(source)}>{t("chatApps.paste")}</button>
      <GoTo view="settings" section="devices">{t("chatApps.share")}</GoTo>
    </>
  );

  return (
    <div className="aps-panel chat-apps">
      <div className="today-add t3-card" id={anchorId("connections", "whatsapp")}>
        <h3 className="t3-label">WhatsApp</h3>
        <p className="t3-muted hint">{t("chatApps.whatsappLimit")}</p>
        <div className="today-add-row">
          {buttons("whatsapp-shared")}
          {projectId ? (
            <label className="today-inline-label">
              <span className="t3-btn t3-btn--sm">{t("today.importChat")}</span>
              <input type="file" accept=".txt,text/plain" className="sr-only" disabled={busy} aria-label={t("today.importChat")}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importChat(f); }} />
            </label>
          ) : <ChooseProject />}
        </div>
        <div className="today-add-row">
          <input className="t3-input" value={message} placeholder={t("chatApps.message")} aria-label={t("chatApps.message")} onChange={(e) => setMessage(e.target.value)} />
          {message.trim()
            ? <a className="t3-btn t3-btn--sm" href={whatsappLink(message)} target="_blank" rel="noopener noreferrer">{t("asstTeam.openWhatsapp")}</a>
            : <button type="button" className="t3-btn t3-btn--sm" disabled>{t("asstTeam.openWhatsapp")}</button>}
        </div>
        {note && <p className={note.error ? "hint err" : "hint"} role={note.error ? "alert" : "status"}>{note.text}</p>}
      </div>
      <div className="today-add t3-card" id={anchorId("connections", "zalo")}>
        <h3 className="t3-label">Zalo</h3>
        <p className="t3-muted hint">{t("chatApps.zaloLimit")}</p>
        <div className="today-add-row">{buttons("zalo-shared")}</div>
      </div>
    </div>
  );
}
