/**
 * One hand-written XML / HTML scanner for the Core (Office files, clash reports). It walks the
 * string by index and char code: no regex per tag, no slice of the rest of the file. It is a
 * lenient tokenizer, not a validator: it reports open tags, close tags and text, in order, and
 * never expands entities beyond the predefined five, `&nbsp;` and numeric references.
 * DOCTYPE and other `<!...>` declarations are skipped, so there is no DTD, no external entity
 * and no file or network access. Untrusted XML that must be rejected on malformed input or
 * capped in size and depth goes through `safeXml.ts` instead.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Decodes `&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;` and numeric references. Unknown references stay as they are. */
export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export interface XmlScanHandler {
  /** An open tag. `selfClose` is true for `<a/>`: no `close` call follows. `attrs` must not be changed: a tag with no attributes gets one shared frozen object. */
  open(name: string, attrs: Record<string, string>, selfClose: boolean): void;
  /** An end tag `</name>`. */
  close(name: string): void;
  /** Text between tags (entities decoded) and CDATA bodies (raw). Never empty. */
  text(text: string): void;
}

export interface XmlScanOptions {
  /** Lower-case element and attribute names (HTML). */
  lower?: boolean;
  /** Drop the namespace prefix of element and attribute names ("w:p" becomes "p"). */
  stripPrefix?: boolean;
  /** Elements whose body is skipped as raw text, up to the end tag ("script", "style"). No `close` call for them. */
  rawText?: ReadonlySet<string>;
}

// Char classes, by char code.
const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12;
const isNameStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
const isNameChar = (c: number) => isNameStart(c) || (c >= 48 && c <= 58) /* digits and ":" */ || c === 46 || c === 45;

const NO_ATTRS: Record<string, string> = Object.freeze({}) as Record<string, string>;

/** Scans `src` and calls the handler for each tag and text, in document order. Never throws on malformed input. */
export function scanXmlDoc(src: string, h: XmlScanHandler, opts: XmlScanOptions = {}): void {
  const n = src.length;
  const lower = opts.lower === true;
  const strip = opts.stripPrefix === true;
  const rawText = opts.rawText;
  // Names repeat a lot. A name is found by its first char and length, then compared in place, so a
  // repeated name costs no new string.
  const known = new Map<number, { raw: string; v: string }[]>();
  const norm = (from: number, to: number): string => {
    const len = to - from;
    const h = src.charCodeAt(from) * 256 + len;
    let list = known.get(h);
    if (list === undefined) known.set(h, (list = []));
    for (let k = 0; k < list.length; k++) {
      const e = list[k]!;
      if (src.startsWith(e.raw, from)) return e.v;
    }
    const raw = src.slice(from, to);
    let v = raw;
    if (strip) v = v.slice(v.lastIndexOf(":") + 1);
    if (lower) v = v.toLowerCase();
    list.push({ raw, v });
    return v;
  };
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      h.text(decodeEntities(src.slice(i)));
      return;
    }
    if (lt > i) h.text(decodeEntities(src.slice(i, lt)));
    const c = src.charCodeAt(lt + 1);
    if (c === 33) {
      // <!-- comment -->, <![CDATA[ ... ]]>, or a declaration (DOCTYPE): skipped, never expanded.
      if (src.startsWith("<!--", lt)) {
        const e = src.indexOf("-->", lt + 4);
        i = e < 0 ? n : e + 3;
      } else if (src.startsWith("<![CDATA[", lt)) {
        const e = src.indexOf("]]>", lt + 9);
        const body = src.slice(lt + 9, e < 0 ? n : e);
        if (body) h.text(body);
        i = e < 0 ? n : e + 3;
      } else {
        // A declaration ends at the first ">" outside quotes and outside an internal subset [ ... ].
        let p = lt + 2;
        let depth = 0;
        let quote = 0;
        for (; p < n; p++) {
          const k = src.charCodeAt(p);
          if (quote) {
            if (k === quote) quote = 0;
          } else if (k === 34 || k === 39) quote = k;
          else if (k === 91) depth++;
          else if (k === 93) depth = depth > 0 ? depth - 1 : 0;
          else if (k === 62 && depth === 0) break;
        }
        i = p < n ? p + 1 : n;
      }
      continue;
    }
    if (c === 63) {
      const e = src.indexOf("?>", lt + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === 47) {
      const e = src.indexOf(">", lt + 2);
      if (e < 0) return;
      let p = lt + 2;
      while (p < e && isSpace(src.charCodeAt(p))) p++;
      let q = p;
      while (q < e && !isSpace(src.charCodeAt(q))) q++;
      if (q > p) h.close(norm(p, q));
      i = e + 1;
      continue;
    }
    // An open tag.
    let p = lt + 1;
    let ok = isNameStart(c);
    let name = "";
    let selfClose = false;
    let attrs = NO_ATTRS;
    if (ok) {
      p++;
      while (p < n && isNameChar(src.charCodeAt(p))) p++;
      name = norm(lt + 1, p);
      for (;;) {
        while (p < n && isSpace(src.charCodeAt(p))) p++;
        if (p >= n) {
          ok = false;
          break;
        }
        const a = src.charCodeAt(p);
        if (a === 62) break;
        if (a === 47) {
          if (src.charCodeAt(p + 1) === 62) {
            selfClose = true;
            p++;
          } else ok = false;
          break;
        }
        const ks = p;
        while (p < n) {
          const k = src.charCodeAt(p);
          if (isSpace(k) || k === 61 || k === 47 || k === 62) break;
          p++;
        }
        if (p === ks) {
          ok = false; // a stray "="
          break;
        }
        const key = norm(ks, p);
        while (p < n && isSpace(src.charCodeAt(p))) p++;
        let val = "";
        if (src.charCodeAt(p) === 61) {
          p++;
          while (p < n && isSpace(src.charCodeAt(p))) p++;
          const q = src.charCodeAt(p);
          if (q === 34 || q === 39) {
            const e = src.indexOf(q === 34 ? '"' : "'", p + 1);
            if (e < 0) {
              ok = false;
              break;
            }
            val = decodeEntities(src.slice(p + 1, e));
            p = e + 1;
          } else {
            const vs = p;
            while (p < n && !isSpace(src.charCodeAt(p)) && src.charCodeAt(p) !== 62) p++;
            // <br class=x/> : the slash belongs to the tag.
            if (p > vs && src.charCodeAt(p - 1) === 47 && src.charCodeAt(p) === 62) {
              p--;
              selfClose = true;
            }
            val = decodeEntities(src.slice(vs, p));
          }
        }
        if (attrs === NO_ATTRS) attrs = {};
        attrs[key] = val;
        if (selfClose) {
          // Reached through an unquoted value: p is on the closing "/", move to ">".
          p++;
          break;
        }
      }
    }
    if (!ok) {
      h.text("<");
      i = lt + 1;
      continue;
    }
    i = p + 1;
    h.open(name, attrs, selfClose);
    if (!selfClose && rawText !== undefined && rawText.has(name)) {
      // The body of script / style is not markup: skip to its end tag.
      let e = i;
      for (;;) {
        e = src.indexOf("</", e);
        if (e < 0) {
          i = n;
          break;
        }
        if (src.slice(e + 2, e + 2 + name.length).toLowerCase() === name) {
          const g = src.indexOf(">", e);
          i = g < 0 ? n : g + 1;
          break;
        }
        e += 2;
      }
    }
  }
}
