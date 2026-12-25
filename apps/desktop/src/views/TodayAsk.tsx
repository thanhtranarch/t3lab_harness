/**
 * The ask box of Today (roadmap/al-tasks-assistant-switches.md BA47, switch `assistant.ask`): one
 * question to `assistant.ask`, answered by the Core's rules from the project's cards. Each sentence
 * carries numbered citations; a click opens the cited card. The answer's text comes from mail, chat
 * and files: React shows it as text.
 */
import type { AssistantResults } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { useLang, useT } from "../i18n";

export function TodayAsk({ projectId, onOpen }: { projectId: string; onOpen: (cardId: string) => void }) {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AssistantResults["assistant.ask"]>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const submit = async () => {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setErr(undefined);
    try {
      setAnswer(await core.call("assistant.ask", { projectId, question: q, lang }));
    } catch (e) {
      setAnswer(undefined);
      setErr(t("today.askFailed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="today-ask">
      <form className="today-filters" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <input
          type="text" className="t3-input" value={question} maxLength={500} placeholder={t("today.askPh")} aria-label={t("today.askPh")}
          onChange={(e) => { setQuestion(e.target.value); if (!e.target.value) { setAnswer(undefined); setErr(undefined); } }}
        />
        <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || !question.trim()}>{t("today.ask")}</button>
      </form>
      {err && <p className="hint err" role="alert">{err}</p>}
      {answer && (
        <div className="today-answer t3-card" role="status">
          {answer.sentences.map((s, i) => (
            <p key={i} className="today-summary">
              {s.text}
              {s.cites.map((n) => {
                const source = answer.sources.find((x) => x.n === n);
                return source && (
                  <button key={n} type="button" className="today-cite t3-data" title={source.title} aria-label={`[${n}] ${source.title}`} onClick={() => onOpen(source.cardId)}>[{n}]</button>
                );
              })}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
