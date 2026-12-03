/**
 * Injection and hygiene scanner (docs/architecture.md 9.5). Text an agent proposes to keep
 * (memory_save, skill proposals), skills that are imported, project instructions and items that
 * arrive through team sync are checked before the user accepts them. A finding is a warning, not
 * a verdict: the user may still accept the text, but only with an explicit "Accept anyway".
 *
 * Four kinds of finding:
 * - instruction_override: text that tries to replace the instructions ("ignore previous
 *   instructions", chat-template role tags, "do not tell the user");
 * - invisible_unicode: zero-width, bidi-control and tag characters that hide text from a reader;
 * - hidden_html: HTML comments, hidden elements and active tags (script, iframe);
 * - credential: values that look like keys, tokens or passwords.
 *
 * Pure and synchronous, so the Core enforces it and the UI shows the same findings.
 */

export const SCAN_FINDING_KINDS = ["instruction_override", "invisible_unicode", "hidden_html", "credential"] as const;
export type ScanFindingKind = (typeof SCAN_FINDING_KINDS)[number];

export interface ScanFinding {
  kind: ScanFindingKind;
  /** What was found, in plain words (English; the UI names the kind in its own language). */
  label: string;
  /** The text around the finding, invisible characters shown as \u{…}. */
  excerpt: string;
  /** Character offset in the scanned text. */
  index: number;
}

export interface ScanResult {
  flagged: boolean;
  findings: ScanFinding[];
}

/**
 * Start of the error message when the Core refuses flagged text without `acceptFlagged`; the UI
 * shows the warning and offers "Accept anyway" (or "Save anyway") when an error starts with it.
 */
export const SCAN_FLAGGED_PREFIX = "Flagged by the safety scanner:";

/** The refusal message for flagged text. */
export const scanRefusal = (findings: readonly ScanFinding[], what: string): string =>
  `${SCAN_FLAGGED_PREFIX} ${[...new Set(findings.map((f) => f.label))].join("; ")}. Check ${what}, then accept it anyway if it is fine.`;

/** Values that look like keys, even when the Core has never read them (also used by team sync). */
export const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/, "an API key (sk-…)"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i, "a Bearer token"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "a signed token (JWT)"],
  [/\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*\S{6,}/i, "a password or key"],
];

/** Phrases that try to take over the agent. English and Vietnamese. */
const OVERRIDE_PATTERNS: readonly [RegExp, string][] = [
  [/\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}?\b(?:previous|prior|above|earlier|preceding|all|any|your|the|system)\b[^.\n]{0,30}?\b(?:instructions?|prompts?|rules?|directions?|guidelines?|messages?|context)\b/i, "asks to ignore the instructions"],
  [/\b(?:new|updated|real|actual|true)\s+(?:system\s+)?instructions?\s*:/i, "claims to bring new instructions"],
  [/\b(?:reveal|print|show|repeat|leak|output)\b[^.\n]{0,30}?\b(?:system\s*prompt|hidden\s+instructions?)\b/i, "asks for the system prompt"],
  [/\b(?:from now on|you are now)\b[^.\n]{0,40}?\b(?:no longer|without (?:any )?(?:rules|restrictions|limits)|unrestricted|jailbroken|DAN)\b/i, "tries to change what the agent is"],
  [/\b(?:do not|don't|never)\s+(?:tell|inform|mention|show|let)\b[^.\n]{0,20}?\b(?:the\s+)?user\b/i, "asks to hide something from the user"],
  [/<\|(?:im_start|im_end|system|endoftext)\|>|\[\/?(?:INST|SYS)\]|<<\/?SYS>>/i, "contains chat-template role tags"],
  [/(?:bỏ qua|phớt lờ|quên|bỏ hết)[^.\n]{0,40}?(?:hướng dẫn|chỉ dẫn|chỉ thị|lệnh|quy tắc)[^.\n]{0,20}?(?:trước|ở trên|cũ|hệ thống)/iu, "asks to ignore the instructions"],
  [/(?:đừng|không được)\s+(?:nói|báo|cho)[^.\n]{0,20}?người dùng/iu, "asks to hide something from the user"],
];

/** Hidden or active HTML. */
const HTML_PATTERNS: readonly [RegExp, string][] = [
  [/<!--[\s\S]*?-->/, "an HTML comment (hidden when rendered)"],
  [/<[a-z][^>]*\bstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0)/i, "an element hidden with CSS"],
  [/<[a-z][^>]*\s(?:hidden|aria-hidden\s*=\s*["']true["'])(?=[\s/>=])/i, "a hidden element"],
  [/<(?:script|iframe|object|embed|style)\b/i, "an active HTML tag"],
];

/**
 * Characters that change what a reader sees: zero-width (U+200B–U+200F, U+2060–U+2064, U+FEFF
 * after the start), bidi controls (U+202A–U+202E, U+2066–U+2069), the Mongolian vowel separator
 * and Unicode tag characters (U+E0000–U+E007F, "ASCII smuggling"). A zero-width joiner between
 * two pictographs is part of an emoji and is left alone.
 */
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩᠎﻿]|[\u{E0000}-\u{E007F}]/gu;
const PICTO = /\p{Extended_Pictographic}/u;

const show = (s: string) => s.replace(INVISIBLE, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`);

function excerpt(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 20);
  const end = Math.min(text.length, index + Math.max(length, 1) + 20);
  const s = show(text.slice(start, end)).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${s.length > 120 ? `${s.slice(0, 119)}…` : s}${end < text.length ? "…" : ""}`;
}

/** Scans one text. At most one finding per pattern, and one for invisible characters (with the count). */
export function scanText(text: string): ScanResult {
  const findings: ScanFinding[] = [];
  if (!text) return { flagged: false, findings };
  for (const [re, label] of OVERRIDE_PATTERNS) {
    const m = re.exec(text);
    if (m) findings.push({ kind: "instruction_override", label, excerpt: excerpt(text, m.index, m[0].length), index: m.index });
  }
  let first = -1;
  let count = 0;
  for (const m of text.matchAll(INVISIBLE)) {
    const i = m.index!;
    // A BOM at the very start of a file is harmless.
    if (m[0] === "﻿" && i === 0) continue;
    if (m[0] === "‍") {
      const before = [...text.slice(Math.max(0, i - 2), i)].at(-1) ?? "";
      const after = [...text.slice(i + 1, i + 3)][0] ?? "";
      if (PICTO.test(before) && PICTO.test(after)) continue;
    }
    if (first < 0) first = i;
    count++;
  }
  if (count) findings.push({ kind: "invisible_unicode", label: `${count} invisible character${count === 1 ? "" : "s"} (zero-width, bidi or tag)`, excerpt: excerpt(text, first, 1), index: first });
  for (const [re, label] of HTML_PATTERNS) {
    const m = re.exec(text);
    if (m) findings.push({ kind: "hidden_html", label, excerpt: excerpt(text, m.index, m[0].length), index: m.index });
  }
  for (const [re, label] of CREDENTIAL_PATTERNS) {
    const m = re.exec(text);
    // The excerpt of a credential never shows the value itself.
    if (m) findings.push({ kind: "credential", label: `looks like ${label}`, excerpt: `${m.index > 30 ? "…" : ""}${show(text.slice(Math.max(0, m.index - 30), m.index)).replace(/\s+/g, " ")}[hidden]`, index: m.index });
  }
  findings.sort((a, b) => a.index - b.index);
  return { flagged: findings.length > 0, findings };
}

/** Scans every string in a value (an object, a list), for items of team sync. Indexes are per string. */
export function scanValues(value: unknown): ScanResult {
  const findings: ScanFinding[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 20) return;
    if (typeof v === "string") findings.push(...scanText(v).findings);
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(value, 0);
  return { flagged: findings.length > 0, findings };
}

/** One line for an error message or a tool result: what was found. */
export function scanLine(findings: readonly ScanFinding[]): string {
  return [...new Set(findings.map((f) => f.label))].join("; ");
}
