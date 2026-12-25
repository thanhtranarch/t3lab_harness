/**
 * Meeting transcript files the user drops in (roadmap/ai-one-click-connect.md, card CN11): WebVTT
 * from Teams or Zoom, and the text of a `.docx` from the Teams recap or a Google Meet document.
 * No sign-in and nothing is fetched. The text stays data (BA15).
 */

export interface Utterance {
  /** Seconds from the start of the meeting; 0 when the file gives no time. */
  at: number;
  /** Empty when the file names nobody. */
  speaker: string;
  text: string;
}

export interface TranscriptParse {
  utterances: Utterance[];
  /** Lines that were not part of anything said (headers, the meeting's title). */
  skipped: number;
}

/** A merged sentence is not grown past this. */
const MAX_UTTERANCE = 500;

const CLOCK = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,]\d{1,3})?`;
// Old Teams .docx files write "0:1:3.0": one digit for the seconds, on a timing line only.
const STAMP = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,]\d{1,3})?`;
const TIMING = new RegExp(String.raw`^${STAMP}\s*-->\s*${STAMP}`);
const TIME_ONLY = new RegExp(String.raw`^\[?${CLOCK}\]?$`);
/** "Lan Tran   0:03": two spaces or a tab before the time, or a name of capitalised words. */
const HEADER_WIDE = new RegExp(String.raw`^(.{1,80}?)(?:\s{2,}|\t)\s*${CLOCK}$`);
const HEADER_NAME = new RegExp(String.raw`^((?:\p{Lu}[\p{L}\p{M}'.-]*)(?:\s+(?:\p{Lu}[\p{L}\p{M}'.-]*|\([^)]{1,30}\))){0,5})\s+${CLOCK}$`, "u");
const SPEAKER = /^([^:<>\d][^:<>]{0,59}?):\s+(\S.*)$/;

const seconds = (h: string | undefined, m: string | undefined, s: string | undefined) => Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);

/** `3723` → `1:02:03`. */
export function clockText(at: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(at / 3600)}:${p(Math.floor(at / 60) % 60)}:${p(Math.floor(at % 60))}`;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: " ", lrm: "", rlm: "" };
const plain = (s: string) => s.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, e: string) => ENTITY[e]!).replace(/\s+/g, " ").trim();

/** "Name: text" when the part before the colon looks like a name. */
function named(line: string): { speaker: string; text: string } | undefined {
  const m = SPEAKER.exec(line);
  return m && m[1]!.trim().split(/\s+/).length <= 6 && !/^https?$/i.test(m[1]!) ? { speaker: m[1]!.trim(), text: m[2]!.trim() } : undefined;
}

/** Adds what was said; a sentence a speaker had not finished is joined to the next cue. */
function say(out: Utterance[], u: Utterance): void {
  if (!u.text) return;
  const prev = out[out.length - 1];
  if (prev && prev.speaker === u.speaker && !/[.!?…]["”')]?$/.test(prev.text) && prev.text.length + u.text.length < MAX_UTTERANCE) prev.text = `${prev.text} ${u.text}`;
  else out.push({ ...u });
}

/** WebVTT: `<v Name>text</v>` (Teams) or "Name: text" (Zoom). */
export function parseVtt(text: string): TranscriptParse {
  const out: Utterance[] = [];
  let skipped = 0;
  for (const block of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const i = lines.findIndex((l) => TIMING.test(l));
    if (i < 0) {
      if (lines.length && !/^(?:WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0]!)) skipped += lines.length;
      continue;
    }
    const t = TIMING.exec(lines[i]!)!;
    const at = seconds(t[1], t[2], t[3]);
    const body = lines.slice(i + 1).join(" ");
    const voices = [...body.matchAll(/<v(?:\.[^\s>]+)*\s+([^>]+)>([\s\S]*?)(?=<\/v>|<v[\s.]|$)/g)];
    if (voices.length) {
      for (const v of voices) say(out, { at, speaker: plain(v[1]!), text: plain(v[2]!) });
    } else {
      const line = plain(body);
      const n = named(line);
      say(out, { at, speaker: n?.speaker ?? "", text: n?.text ?? line });
    }
  }
  return { utterances: out, skipped };
}

/**
 * The text of a `.docx` transcript, one paragraph or line break per line. Three layouts: a "Name  0:03"
 * line then the text; a "0:0:3.1 --> 0:0:5.0" line, the name, then the text; "Name: text" lines with
 * times on their own lines.
 */
export function parseTranscriptText(text: string): TranscriptParse {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  const header = (l: string) => HEADER_WIDE.exec(l) ?? HEADER_NAME.exec(l);
  const layout = lines.some((l) => TIMING.test(l)) ? "timing" : lines.some((l) => header(l)) ? "header" : "named";
  const out: Utterance[] = [];
  let skipped = 0;
  let at = 0;
  let speaker: string | undefined;
  let needName = false;
  for (const l of lines) {
    if (layout === "timing") {
      const t = TIMING.exec(l);
      if (t) {
        at = seconds(t[1], t[2], t[3]);
        needName = true;
      } else if (needName) {
        speaker = l;
        needName = false;
      } else if (speaker !== undefined) say(out, { at, speaker, text: l });
      else skipped++;
    } else if (layout === "header") {
      const h = header(l);
      if (h) {
        speaker = h[1]!.trim();
        at = seconds(h[2], h[3], h[4]);
      } else if (speaker !== undefined) say(out, { at, speaker, text: l });
      else skipped++;
    } else {
      const t = TIME_ONLY.exec(l);
      const n = t ? undefined : named(l);
      if (t) at = seconds(t[1], t[2], t[3]);
      else if (n) {
        speaker = n.speaker;
        say(out, { at, ...n });
      } else if (speaker !== undefined) say(out, { at, speaker, text: l });
      else skipped++;
    }
  }
  return { utterances: out, skipped };
}
