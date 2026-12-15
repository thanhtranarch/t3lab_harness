import type { ReactNode } from "react";

// The small part of Markdown that models put in plain answer text: **bold**, *italic* or _italic_,
// `code`, "# heading" lines and "- item" / "* item" bullets. Code fences and tables are split out
// before this runs (splitBlocks); links stay as text. No HTML is ever produced from the text itself.

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+`|\*[^*\s][^*\n]*?\*|(?<![\p{L}\p{N}])_[^_\s][^_\n]*?_(?![\p{L}\p{N}]))/u;

/** One line's inline marks as React nodes. */
export function inlineMarks(text: string, keyBase = ""): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  for (;;) {
    const m = INLINE.exec(rest);
    if (!m) break;
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const tok = m[0];
    const key = `${keyBase}m${n++}`;
    if (tok.startsWith("**") || tok.startsWith("__")) out.push(<strong key={key}>{inlineMarks(tok.slice(2, -2), `${key}.`)}</strong>);
    else if (tok.startsWith("`")) out.push(<code key={key} className="md-code">{tok.slice(1, -1)}</code>);
    else out.push(<em key={key}>{inlineMarks(tok.slice(1, -1), `${key}.`)}</em>);
    rest = rest.slice(m.index + tok.length);
  }
  if (rest) out.push(rest);
  return out;
}

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;

/** Answer text with its Markdown marks rendered; the text keeps its own line breaks (.a-text is pre-wrap). */
export function renderMarkdownText(text: string): ReactNode[] {
  if (!/[*_`#]|^\s*[-+]\s/m.test(text)) return [text];
  const lines = text.split("\n");
  return lines.flatMap((line, i) => {
    const nl = i < lines.length - 1 ? "\n" : "";
    const h = HEADING.exec(line);
    if (h) return [<strong key={`l${i}`} className="md-heading">{inlineMarks(h[1]!, `l${i}.`)}</strong>, nl];
    const b = BULLET.exec(line);
    if (b) return [`${b[1]}• `, ...inlineMarks(b[2]!, `l${i}.`), nl];
    return [...inlineMarks(line, `l${i}.`), nl];
  });
}
