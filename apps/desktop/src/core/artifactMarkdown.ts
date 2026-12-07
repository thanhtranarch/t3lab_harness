/**
 * Markdown artifacts to HTML for the sandboxed frame (roadmap/e-artifacts.md, E.5.5).
 *
 * Safety comes from the order of work: the whole text is escaped first (`& < > " '`), so no
 * character of the input can open a tag or an attribute. Then only the tags below are added:
 * h1–h6, p, ul, ol, li, table, thead, tbody, tr, th, td, pre, code, strong, em, hr,
 * blockquote, `<span class="link">` and `<img src="data:image/…">`. No other attribute is ever
 * written. Raw HTML in the Markdown shows as text. Links never become `<a>`: they show their
 * text and their URL. Images are kept only for base64 `data:image/(png|jpeg|gif|webp)` URLs.
 * The result still goes to the frame with scripts off, so a bug here lands in the sandbox.
 */

/** Tags the output may hold; `span` only as `<span class="link">`, `img` only with a data `src`. */
export const ARTIFACT_MD_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "li", "table", "thead", "tbody", "tr",
  "th", "td", "pre", "code", "strong", "em", "hr", "blockquote", "span", "img",
] as const;

/** A data URL that may be an image `src`: base64, raster types only (no SVG). */
export const DATA_IMAGE_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Quotes and lists deeper than this are shown as text, so hostile input cannot exhaust the stack. */
const MAX_DEPTH = 16;
/** Longest bold or italic run; keeps the emphasis patterns linear on hostile input. */
const MAX_EMPHASIS = 1000;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

export function markdownToHtml(md: string): string {
  // NUL is the placeholder marker of the inline pass; it never comes from the input.
  const text = escapeHtml(md.replace(/\0/g, "").replace(/\r\n?/g, "\n"));
  const lines = text.split("\n").map((l) => l.replace(/^\t+/, (t) => "    ".repeat(t.length)));
  return blocks(lines, 0, false);
}

// ---------------------------------------------------------------------------------------------
// Blocks. Lines are already escaped, so a quote marker is "&gt;".

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}&gt; ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const isBlank = (l: string) => l.trim() === "";
const indentOf = (l: string) => l.length - l.trimStart().length;

function fenceOpen(l: string): { mark: string } | null {
  const m = FENCE.exec(l);
  if (!m) return null;
  const mark = m[1]!;
  // A backtick fence's info string has no backtick (otherwise it is inline code).
  if (mark[0] === "`" && m[2]!.includes("`")) return null;
  return { mark };
}

function itemOf(l: string) {
  const m = ITEM.exec(l);
  if (!m) return null;
  const marker = m[2]!;
  const ordered = /\d/.test(marker);
  return { indent: m[1]!.length, marker, ordered, kind: ordered ? marker.slice(-1) : marker, gap: m[3]!.length, rest: m[4]! };
}

/** A line that ends a paragraph and starts another block. */
function startsBlock(l: string): boolean {
  if (fenceOpen(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l)) return true;
  const it = itemOf(l);
  // Only a non-empty item interrupts a paragraph; an ordered one only when it starts at 1.
  return !!it && it.indent <= 3 && it.rest.trim() !== "" && (!it.ordered || /^1[.)]$/.test(it.marker));
}

function splitRow(l: string): string[] {
  let s = l.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
}

function isTableStart(lines: string[], i: number): boolean {
  const head = lines[i]!;
  const delim = lines[i + 1];
  if (delim === undefined || !head.includes("|") || !DELIMITER_ROW.test(delim) || !delim.includes("-")) return false;
  if (!delim.includes("|") && splitRow(head).length !== 1) return false;
  return splitRow(head).length === splitRow(delim).length;
}

function blocks(lines: string[], depth: number, tight: boolean): string {
  if (depth > MAX_DEPTH) {
    const body = lines.filter((l) => !isBlank(l)).join("\n");
    return body ? `<p>${inline(body)}</p>` : "";
  }
  let out = "";
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = fenceOpen(line);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence.mark[0] === "`" ? "`" : "~"}{${fence.mark.length},}[ \\t]*$`);
      const body: string[] = [];
      i++;
      while (i < n && !close.test(lines[i]!)) body.push(lines[i++]!);
      i++; // the closing fence; an unclosed fence runs to the end
      out += `<pre><code>${body.join("\n")}${body.length ? "\n" : ""}</code></pre>`;
      continue;
    }

    const h = HEADING.exec(line);
    if (h) {
      const level = h[1]!.length;
      out += `<h${level}>${inline(h[2] ?? "")}</h${level}>`;
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out += "<hr>";
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < n) {
        const l = lines[i]!;
        if (QUOTE.test(l)) body.push(l.replace(QUOTE, ""));
        else if (!isBlank(l) && !startsBlock(l) && body.length && !isBlank(body[body.length - 1]!)) body.push(l);
        else break;
        i++;
      }
      out += `<blockquote>${blocks(body, depth + 1, false)}</blockquote>`;
      continue;
    }

    const item = itemOf(line);
    if (item && item.indent <= 3) {
      const r = list(lines, i, depth);
      out += r.html;
      i = r.next;
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < n && !isBlank(lines[i]!) && lines[i]!.includes("|") && !startsBlock(lines[i]!)) rows.push(splitRow(lines[i++]!));
      const cells = (r: string[], tag: string) =>
        head.map((_, c) => `<${tag}>${inline(r[c] ?? "")}</${tag}>`).join("");
      out += `<table><thead><tr>${cells(head, "th")}</tr></thead>`;
      if (rows.length) out += `<tbody>${rows.map((r) => `<tr>${cells(r, "td")}</tr>`).join("")}</tbody>`;
      out += "</table>";
      continue;
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < n && !isBlank(lines[i]!) && !startsBlock(lines[i]!) && !isTableStart(lines, i)) para.push(lines[i++]!.trim());
    const html = inline(para.join("\n"));
    out += tight ? html : `<p>${html}</p>`;
  }
  return out;
}

function list(lines: string[], start: number, depth: number): { html: string; next: number } {
  const first = itemOf(lines[start]!)!;
  const items: string[][] = [];
  let i = start;
  let cur: string[] = [];
  let contentIndent = 0;
  let sawBlank = false;
  let loose = false;
  while (i < lines.length) {
    const l = lines[i]!;
    const it = itemOf(l);
    if (it && it.kind === first.kind && it.indent < (items.length ? contentIndent : 4) && !RULE.test(l)) {
      if (items.length && sawBlank) loose = true;
      // Over four spaces after the marker: the content starts one space after it.
      const gap = it.gap > 4 || it.rest === "" ? 1 : it.gap;
      contentIndent = it.indent + it.marker.length + gap;
      cur = [it.gap > 4 ? " ".repeat(it.gap - 1) + it.rest : it.rest];
      items.push(cur);
      sawBlank = false;
      i++;
      continue;
    }
    if (isBlank(l)) {
      cur.push("");
      sawBlank = true;
      i++;
      continue;
    }
    if (indentOf(l) >= contentIndent) {
      if (sawBlank && cur.some((x) => !isBlank(x))) loose = true;
      cur.push(l.slice(contentIndent));
      sawBlank = false;
      i++;
      continue;
    }
    // Lazy continuation of the item's paragraph.
    if (!sawBlank && !startsBlock(l) && !isTableStart(lines, i)) {
      cur.push(l.trim());
      i++;
      continue;
    }
    break;
  }
  // Blank lines after the last item belong to the document, not the list.
  while (i > start && isBlank(lines[i - 1]!)) i--;
  for (const it of items) while (it.length && isBlank(it[it.length - 1]!)) it.pop();
  const tag = first.ordered ? "ol" : "ul";
  const body = items.map((it) => `<li>${blocks(it, depth + 1, !loose)}</li>`).join("");
  return { html: `<${tag}>${body}</${tag}>`, next: i };
}

// ---------------------------------------------------------------------------------------------
// Inline. The text is escaped; finished pieces go to a stash and leave a "\0<n>\0" placeholder,
// so later patterns cannot cut into them and every tag pair stays closed and nested.

const PUNCT = /[!-/:-@[-`{-~]/;
const ENTITY = /^&(?:amp|lt|gt|quot|#39);/;

function inline(s: string): string {
  const stash: string[] = [];
  const put = (html: string) => `\0${stash.push(html) - 1}\0`;

  // Next position of a character at or after `from`, cached so a scan stays linear.
  const cache = new Map<string, number>();
  const find = (ch: string, from: number): number => {
    const known = cache.get(ch);
    if (known !== undefined && (known === -1 || known >= from)) return known;
    const at = s.indexOf(ch, from);
    cache.set(ch, at);
    return at;
  };

  // Backtick runs: the next run of the same length closes a code span.
  const runs: { at: number; len: number }[] = [];
  for (let k = 0; k < s.length; k++) {
    if (s[k] !== "`") continue;
    let e = k;
    while (s[e] === "`") e++;
    runs.push({ at: k, len: e - k });
    k = e - 1;
  }
  const nextSame = new Array<number>(runs.length).fill(-1);
  const lastByLen = new Map<number, number>();
  for (let r = runs.length - 1; r >= 0; r--) {
    nextSame[r] = lastByLen.get(runs[r]!.len) ?? -1;
    lastByLen.set(runs[r]!.len, r);
  }
  let run = 0;

  let t = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === "\\" && i + 1 < s.length) {
      const ent = ENTITY.exec(s.slice(i + 1, i + 7));
      if (ent) {
        t += put(ent[0]);
        i += 1 + ent[0].length;
        continue;
      }
      if (PUNCT.test(s[i + 1]!)) {
        t += put(s[i + 1]!);
        i += 2;
        continue;
      }
    }
    if (c === "`") {
      while (run < runs.length && runs[run]!.at < i) run++;
      const open = runs[run]!;
      const close = nextSame[run]!;
      if (close >= 0) {
        const end = runs[close]!.at;
        let code = s.slice(i + open.len, end).replace(/\n/g, " ");
        if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim()) code = code.slice(1, -1);
        t += put(`<code>${code}</code>`);
        i = end + open.len;
        while (run < runs.length && runs[run]!.at < i) run++;
      } else {
        t += "`".repeat(open.len);
        i += open.len;
      }
      continue;
    }
    if (c === "[" || (c === "!" && s[i + 1] === "[")) {
      const image = c === "!";
      const textStart = i + (image ? 2 : 1);
      const close = find("]", textStart);
      const open = find("[", textStart);
      if (close >= 0 && (open < 0 || open > close) && s[close + 1] === "(") {
        const end = find(")", close + 2);
        if (end >= 0) {
          const label = s.slice(textStart, close);
          const target = s.slice(close + 2, end).trim();
          const src = target.split(/\s+/)[0] ?? "";
          if (image && DATA_IMAGE_URL.test(src)) t += put(`<img src="${src}">`);
          else t += put(`<span class="link">${inline(label)}${target ? ` (${target})` : ""}</span>`);
          i = end + 1;
          continue;
        }
      }
    }
    t += c;
    i++;
  }

  const em = (x: string) =>
    x
      .replace(new RegExp(`\\*(?=\\S)([\\s\\S]{0,${MAX_EMPHASIS}}?\\S)\\*`, "g"), (_, b: string) => put(`<em>${b}</em>`))
      .replace(new RegExp(`(?<![\\w\\0])_(?=\\S)([\\s\\S]{0,${MAX_EMPHASIS}}?\\S)_(?![\\w])`, "g"), (_, b: string) => put(`<em>${b}</em>`));
  t = t
    .replace(new RegExp(`\\*\\*\\*(?=\\S)([\\s\\S]{0,${MAX_EMPHASIS}}?\\S)\\*\\*\\*`, "g"), (_, b: string) => put(`<strong><em>${b}</em></strong>`))
    .replace(new RegExp(`\\*\\*(?=\\S)([\\s\\S]{0,${MAX_EMPHASIS}}?\\S)\\*\\*`, "g"), (_, b: string) => put(`<strong>${em(b)}</strong>`))
    .replace(new RegExp(`(?<![\\w\\0])__(?=\\S)([\\s\\S]{0,${MAX_EMPHASIS}}?\\S)__(?![\\w])`, "g"), (_, b: string) => put(`<strong>${em(b)}</strong>`));
  t = em(t);

  // Placeholders may hold placeholders; each pass resolves one level.
  for (let pass = 0; pass < 8 && t.includes("\0"); pass++) t = t.replace(/\0(\d+)\0/g, (_, k: string) => stash[Number(k)] ?? "");
  return t.replace(/\0/g, "");
}
