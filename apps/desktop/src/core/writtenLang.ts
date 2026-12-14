/**
 * The language a user writes in, read from their own chat messages (the mini window, roadmap/tasks.md
 * MW1): with the UI language on "system", the window speaks the language the user writes in.
 * Pure, no React. Only "vi" and "en" exist in the UI (i18n/index.ts).
 */
import type { Lang } from "../i18n";

/** Letters only Vietnamese uses among the languages the UI has (base letters and tone marks). */
const VI = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
const WORD = /\b[a-z]{2,}\b/gi;

/** "vi" for Vietnamese text, "en" for three or more plain Latin words, else undefined (code, a number, "ok"). */
export function writtenLang(text: string): Lang | undefined {
  const plain = text.replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+|@\S+|\/\S+/g, " ");
  if (VI.test(plain.normalize("NFC"))) return "vi";
  return (plain.match(WORD)?.length ?? 0) >= 3 ? "en" : undefined;
}

/** The language of the user's latest message that shows one. */
export function lastWrittenLang(messages: readonly { role: string; text: string }[]): Lang | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "user") continue;
    const l = writtenLang(m.text);
    if (l) return l;
  }
  return undefined;
}
