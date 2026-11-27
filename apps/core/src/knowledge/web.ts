/**
 * Web pages for knowledge bases (Knowledge 3). A page is fetched only when the user presses
 * Add (or Refresh) in the Knowledge view; nothing is fetched in the background.
 *
 * Rules: http and https only, robots.txt is read first and honoured (our agent name and "*"),
 * at most 5 redirects (each checked again), 20 s and 5 MB per page, HTML or plain text only.
 * The main text is found readability-style: drop scripts, navigation and boilerplate, score
 * blocks by text length, commas and link density, keep the best container.
 */
import { headingLevel, type Unit } from "./chunk.js";
import { decodeEntities } from "./office.js";

export const WEB_USER_AGENT = "T3LabHarness/0.2 (knowledge page fetch; on user request)";
export const ROBOTS_AGENT = "t3labharness";
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_ROBOTS_BYTES = 512 * 1024;
const PAGE_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

export class WebFetchError extends Error {}

/** One block of the page's main text. level > 0: a heading. */
export interface WebBlock {
  text: string;
  level: number;
  /** A Markdown table (kept as one block). */
  table?: boolean;
}

export interface WebPage {
  /** The address after redirects. */
  url: string;
  title: string;
  blocks: WebBlock[];
  fetchedAt: string;
  bytes: number;
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  signal?: AbortSignal;
  maxBytes?: number;
}

export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new WebFetchError("Not a web address. Type the full address, starting with https://");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new WebFetchError("Only http and https addresses can be added");
  if (u.username || u.password) throw new WebFetchError("Addresses with a user name or password are not added");
  u.hash = "";
  return u;
}

/* ── robots.txt ── */

interface RobotsGroup {
  agents: string[];
  rules: { allow: boolean; path: string }[];
}

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let cur: RobotsGroup | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!cur || (key !== "allow" && key !== "disallow")) continue;
      cur.rules.push({ allow: key === "allow", path: value });
    }
  }
  return groups;
}

const ruleMatches = (rule: string, path: string): boolean => {
  if (!rule) return false;
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
};

/** RFC 9309: the group for our agent (else "*"); the longest matching rule wins; allow wins a tie. */
export function robotsAllows(groups: RobotsGroup[], path: string, agent = ROBOTS_AGENT): boolean {
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let best: { allow: boolean; len: number } | undefined;
  for (const g of use) {
    for (const r of g.rules) {
      if (!ruleMatches(r.path, path)) continue;
      const len = r.path.length;
      if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
    }
  }
  return best ? best.allow : true;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) throw new WebFetchError(`The page is ${Math.round(len / 1048576)} MB; the limit is ${Math.round(max / 1048576)} MB`);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel().catch(() => {});
      throw new WebFetchError(`The page is larger than ${Math.round(max / 1048576)} MB`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const reachError = (u: URL, err: unknown) => {
  const e = err as { name?: string; cause?: { code?: string } };
  const why = e.name === "TimeoutError" ? "no answer in time" : e.cause?.code ?? (err instanceof Error ? err.message : String(err));
  return new WebFetchError(`Could not reach ${u.host}: ${why}`);
};

/** robots.txt of the origin: missing (4xx) allows all; a server error refuses (RFC 9309, 2.3.1.4). */
async function robotsFor(origin: URL, f: typeof fetch, signal?: AbortSignal): Promise<RobotsGroup[]> {
  const url = new URL("/robots.txt", origin);
  let res: Response;
  try {
    res = await f(url, { headers: { "user-agent": WEB_USER_AGENT }, redirect: "follow", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000) });
  } catch (err) {
    throw reachError(origin, err);
  }
  if (res.status >= 500) throw new WebFetchError(`${origin.host} answered robots.txt with ${res.status}; the page is not fetched. Try again later.`);
  if (!res.ok) return [];
  const body = await readCapped(res, MAX_ROBOTS_BYTES).catch(() => new Uint8Array());
  return parseRobots(new TextDecoder().decode(body));
}

function charsetOf(contentType: string, head: Uint8Array): string {
  const m = /charset\s*=\s*"?([\w.-]+)/i.exec(contentType);
  if (m) return m[1]!;
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w.-]+)/i.exec(new TextDecoder("latin1").decode(head.subarray(0, 4096)));
  return meta?.[1] ?? "utf-8";
}

/** Fetches one page with robots.txt, redirects and size limits, and extracts its main text. */
export async function fetchPage(raw: string, opts: FetchOptions = {}): Promise<WebPage> {
  const f = opts.fetchImpl ?? globalThis.fetch;
  const max = opts.maxBytes ?? MAX_PAGE_BYTES;
  let url = checkUrl(raw);
  const robots = new Map<string, RobotsGroup[]>();
  for (let hop = 0; ; hop++) {
    if (!robots.has(url.origin)) robots.set(url.origin, await robotsFor(url, f, opts.signal));
    if (!robotsAllows(robots.get(url.origin)!, `${url.pathname}${url.search}`)) throw new WebFetchError(`${url.host} does not allow automatic fetching of ${url.pathname} (robots.txt). Save the page as a file and add the file instead.`);
    let res: Response;
    try {
      const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
      res = await f(url, { headers: { "user-agent": WEB_USER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.8" }, redirect: "manual", signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout });
    } catch (err) {
      throw reachError(url, err);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (hop >= MAX_REDIRECTS) throw new WebFetchError("Too many redirects");
      url = checkUrl(new URL(res.headers.get("location")!, url).href);
      continue;
    }
    if (!res.ok) throw new WebFetchError(`${url.host} answered ${res.status} ${res.statusText}`.trim());
    const type = (res.headers.get("content-type") ?? "text/html").toLowerCase();
    const html = /html|xml/.test(type);
    if (!html && !type.startsWith("text/plain")) throw new WebFetchError(`The address returns ${type.split(";")[0]}, not a web page. Download the file and add it from the project folder.`);
    const body = await readCapped(res, max);
    let text: string;
    try {
      text = new TextDecoder(charsetOf(type, body)).decode(body);
    } catch {
      text = new TextDecoder().decode(body);
    }
    const fetchedAt = (opts.now?.() ?? new Date()).toISOString();
    if (!html) return { url: url.href, title: url.pathname.split("/").pop() || url.host, blocks: text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ text: t, level: 0 })), fetchedAt, bytes: body.length };
    const page = extractMain(text);
    return { url: url.href, title: page.title || url.host, blocks: page.blocks, fetchedAt, bytes: body.length };
  }
}

/* ── Main text extraction ── */

interface Node {
  tag: string;
  attrs: string;
  children: (Node | string)[];
  parent?: Node;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const DROP = new Set(["script", "style", "noscript", "template", "svg", "iframe", "canvas", "form", "button", "select", "textarea", "object", "video", "audio", "picture", "head"]);
const BOILER = new Set(["nav", "header", "footer", "aside", "menu"]);
const BLOCK = new Set(["p", "div", "section", "article", "main", "li", "ul", "ol", "dl", "dt", "dd", "blockquote", "pre", "table", "tr", "td", "th", "tbody", "thead", "h1", "h2", "h3", "h4", "h5", "h6", "figure", "figcaption", "body", "br", "hr"]);
const UNLIKELY = /banner|breadcrumb|combx|comment|community|cookie|consent|disqus|extra|foot|header|legend|menu|modal|related|remark|replies|rss|share|shoutbox|sidebar|skyscraper|social|sponsor|ad-break|agegate|pagination|pager|popup|subscribe|newsletter|navbar|nav-|-nav\b/i;
const MAYBE = /and|article|body|column|content|main|shadow|entry|post|text|story/i;

/** A forgiving HTML tree: unknown close tags are ignored; an open tag is closed by its own close tag. */
export function parseHtml(html: string): Node {
  const root: Node = { tag: "#root", attrs: "", children: [] };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let at = 0;
  let skipUntil: string | undefined;
  for (const m of html.matchAll(re)) {
    const tag = m[2]?.toLowerCase();
    if (skipUntil) {
      if (m[1] === "/" && tag === skipUntil) {
        skipUntil = undefined;
        at = m.index + m[0].length;
      }
      continue;
    }
    if (m.index > at) cur.children.push(html.slice(at, m.index));
    at = m.index + m[0].length;
    if (!tag) continue;
    if (m[1] === "/") {
      for (let n: Node | undefined = cur; n && n !== root; n = n.parent) {
        if (n.tag === tag) {
          cur = n.parent ?? root;
          break;
        }
      }
      continue;
    }
    if (DROP.has(tag)) {
      if (!/\/\s*$/.test(m[3] ?? "")) skipUntil = tag;
      continue;
    }
    const node: Node = { tag, attrs: m[3] ?? "", children: [], parent: cur };
    // A new <p> or <li> closes an open one (as HTML does).
    if ((tag === "p" || tag === "li") && cur.tag === tag && cur.parent) {
      cur = cur.parent;
      node.parent = cur;
    }
    cur.children.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3] ?? "")) cur = node;
  }
  if (!skipUntil && at < html.length) cur.children.push(html.slice(at));
  return root;
}

const attr = (n: Node, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(n.attrs)?.slice(1).find((x) => x !== undefined) ?? "";
const classId = (n: Node) => `${attr(n, "class")} ${attr(n, "id")} ${attr(n, "role")}`;

function textOf(n: Node | string): string {
  if (typeof n === "string") return decodeEntities(n);
  return n.children.map((c) => (typeof c !== "string" && BLOCK.has(c.tag) ? ` ${textOf(c)} ` : textOf(c))).join("");
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function linkText(n: Node): number {
  let k = 0;
  for (const c of n.children) if (typeof c !== "string") k += c.tag === "a" ? clean(textOf(c)).length : linkText(c);
  return k;
}

/** Removes navigation, headers, footers and nodes whose class or id says they are not content. */
function prune(n: Node): void {
  n.children = n.children.filter((c) => {
    if (typeof c === "string") return true;
    if (BOILER.has(c.tag)) return false;
    const ci = classId(c);
    if (c.tag !== "body" && c.tag !== "article" && c.tag !== "main" && UNLIKELY.test(ci) && !MAYBE.test(ci)) return false;
    if (/\bhidden\b/i.test(c.attrs) || /display\s*:\s*none/i.test(attr(c, "style")) || attr(c, "aria-hidden") === "true") return false;
    prune(c);
    return true;
  });
}

/** Readability-style scoring: paragraphs give points to their parent (and half to the grandparent). */
function bestContainer(body: Node): Node {
  const scores = new Map<Node, number>();
  const visit = (n: Node) => {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.tag === "p" || c.tag === "pre" || c.tag === "td" || c.tag === "li" || c.tag === "blockquote") {
        const t = clean(textOf(c));
        if (t.length >= 25) {
          const s = 1 + (t.match(/[,，、]/g)?.length ?? 0) + Math.min(Math.floor(t.length / 100), 3);
          if (c.parent) scores.set(c.parent, (scores.get(c.parent) ?? 0) + s);
          if (c.parent?.parent) scores.set(c.parent.parent, (scores.get(c.parent.parent) ?? 0) + s / 2);
        }
      }
      visit(c);
    }
  };
  visit(body);
  let best: Node = body;
  let top = 0;
  for (const [n, s0] of scores) {
    const total = clean(textOf(n)).length || 1;
    let s = s0 * (1 - Math.min(1, linkText(n) / total));
    if (n.tag === "article" || n.tag === "main" || /\b(article|content|main|post|entry)\b/i.test(classId(n))) s *= 1.25;
    if (s > top) {
      top = s;
      best = n;
    }
  }
  // Siblings that score well belong to the same article (a split body): take the parent.
  if (best.parent && best !== body) {
    const sibs = best.parent.children.filter((c): c is Node => typeof c !== "string" && c !== best && (scores.get(c) ?? 0) >= top * 0.5);
    if (sibs.length) best = best.parent;
  }
  return clean(textOf(best)).length >= 200 ? best : body;
}

function tableBlock(t: Node): string {
  const rows: string[][] = [];
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.tag === "tr") rows.push(c.children.filter((x): x is Node => typeof x !== "string" && (x.tag === "td" || x.tag === "th")).map((x) => clean(textOf(x)).replace(/\|/g, "\\|")));
      else if (c.tag !== "table") walk(c);
    }
  };
  walk(t);
  const w = Math.max(0, ...rows.map((r) => r.length));
  if (!w) return "";
  const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return [line(rows[0]!), `|${" --- |".repeat(w)}`, ...rows.slice(1).map(line)].join("\n");
}

function blocksOf(root: Node): WebBlock[] {
  const out: WebBlock[] = [];
  let inline = "";
  const flush = () => {
    const t = clean(inline);
    if (t) out.push({ text: t, level: 0 });
    inline = "";
  };
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (typeof c === "string") {
        inline += decodeEntities(c);
        continue;
      }
      const h = /^h([1-6])$/.exec(c.tag);
      if (h) {
        flush();
        const t = clean(textOf(c));
        if (t) out.push({ text: t, level: Number(h[1]) });
      } else if (c.tag === "table") {
        flush();
        const t = tableBlock(c);
        if (t) out.push({ text: t, level: 0, table: true });
      } else if (c.tag === "br") inline += "\n";
      else if (BLOCK.has(c.tag)) {
        flush();
        walk(c);
        flush();
      } else walk(c);
    }
  };
  walk(root);
  flush();
  return out;
}

/** Title and main text blocks of an HTML page. */
export function extractMain(html: string): { title: string; blocks: WebBlock[] } {
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)/i.exec(html)?.[1];
  const tree = parseHtml(html);
  const find = (n: Node, tag: string): Node | undefined => {
    for (const c of n.children) {
      if (typeof c === "string") continue;
      if (c.tag === tag) return c;
      const f = find(c, tag);
      if (f) return f;
    }
    return undefined;
  };
  const body = find(tree, "body") ?? tree;
  prune(body);
  const main = bestContainer(body);
  const blocks = blocksOf(main);
  const h1 = blocks.find((b) => b.level === 1)?.text;
  const title = clean(decodeEntities(og ?? titleTag ?? h1 ?? "")).slice(0, 200);
  return { title, blocks };
}

/** Page blocks as chunking units: HTML headings first, then the numbered / Điều rules. */
export function webUnits(blocks: WebBlock[]): Unit[] {
  return blocks.map((b) => {
    const level = b.level || (b.table ? 0 : headingLevel(b.text));
    return { text: b.text, para: true, ...(level ? { heading: level } : {}), ...(b.table ? { own: true } : {}) };
  });
}
