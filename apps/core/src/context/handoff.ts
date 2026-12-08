/**
 * The budgeted summary of a handoff inside a thread (5.6, Hub 2): what the next agent gets
 * when the chat goes on with it. Built from the step 16 compaction code: the chat's last
 * compaction summary (or the plain extract of older turns), the recent turns word for word,
 * the open change sets and the memories. No model call: the same input gives the same text.
 */
import { HUB2_DEFAULTS, revitDocumentName, type ChangeSet, type Memory } from "@t3lab/protocol";
import { CHARS_PER_TOKEN, extractSummary, transcript, type Turn } from "./assembly.js";

export interface HandoffInput {
  fromLabel: string;
  toLabel: string;
  note?: string;
  /** The chat's last compaction summary, if it was compacted. */
  compaction?: string;
  /** The turns after the compaction (all turns when there was none). */
  turns: Turn[];
  changeSets: ChangeSet[];
  memories: Memory[];
  budgetTokens?: number;
  recentTurns?: number;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(0, n - 1))}…` : s);

function changeLines(sets: ChangeSet[]): string[] {
  const out: string[] = [];
  for (const cs of sets) {
    const pending = cs.items.filter((i) => i.status === "pending" && !i.excluded);
    const written = cs.items.filter((i) => i.mode === "written" && i.status === "applied");
    if (!pending.length && !written.length) continue;
    if (cs.target === "files") {
      for (const i of [...pending, ...written]) if (i.kind === "file") out.push(`- ${i.path} (${i.mode === "staged" ? "staged, not in the folder yet" : "written, can be undone"}, +${i.added} −${i.removed} lines, by ${i.from.label ?? i.from.id})`);
    } else if (cs.target === "issues") {
      out.push(`- Issues: ${pending.length} staged issue${pending.length === 1 ? "" : "s"} to file, not filed yet`);
    } else {
      const elements = new Set(pending.flatMap((i) => (i.kind === "revit" ? [i.elementId] : []))).size;
      out.push(`- Revit ${cs.document ? revitDocumentName(cs.document) : "model"}: ${pending.length} staged parameter change${pending.length === 1 ? "" : "s"} on ${elements} element${elements === 1 ? "" : "s"}`);
    }
  }
  return out;
}

/** The summary text and its estimated tokens. Sections are cut so the whole fits the budget. */
export function handoffSummary(o: HandoffInput): { text: string; tokens: number } {
  const budgetChars = (o.budgetTokens ?? HUB2_DEFAULTS.handoffSummaryTokens) * CHARS_PER_TOKEN;
  const keep = o.recentTurns ?? HUB2_DEFAULTS.handoffRecentTurns;
  const recent = o.turns.slice(-keep);
  const older = o.turns.slice(0, Math.max(0, o.turns.length - keep));
  const head = [
    `Handoff in T3Lab Harness: ${o.fromLabel} handed this chat to you (${o.toLabel}). You continue the work in the same chat.`,
    "The chat was shortened to this summary to fit; ask the user if you need something that is not here.",
    o.note ? `\nNote: ${clip(o.note, 1000)}` : "",
  ].filter(Boolean).join("\n");
  const changes = changeLines(o.changeSets);
  const changeText = changes.length ? `\nOpen change sets (waiting for the user's review; do not redo them):\n${changes.slice(0, 40).join("\n")}` : "";
  const mems = o.memories.slice(0, 30).map((m) => `- (${m.projectId ? m.kind : `global ${m.kind}`}) ${clip(m.body, 300)}`);
  const memText = mems.length ? `\nMemories the user saved:\n${mems.join("\n")}` : "";
  // What is left goes to the earlier part (40 %) and the recent turns (60 %).
  const left = Math.max(400, budgetChars - head.length - changeText.length - memText.length - 200);
  const earlierRaw = older.length ? extractSummary(o.compaction, older) : (o.compaction ?? "");
  const earlier = earlierRaw ? `\nSummary of earlier turns:\n${clip(earlierRaw, Math.floor(left * 0.4))}` : "";
  const recentText = recent.length ? `\nRecent turns:\n${transcript(recent, Math.max(200, left - earlier.length))}` : "";
  const text = [head, earlier, recentText, clip(changeText, 2400), clip(memText, 2400)].filter(Boolean).join("\n");
  const cut = clip(text, budgetChars);
  return { text: cut, tokens: Math.ceil(cut.length / CHARS_PER_TOKEN) };
}
