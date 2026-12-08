/**
 * A small XML reader for files from outside (BCF). It has no DTD support on purpose: a DOCTYPE or
 * ENTITY declaration is refused, so there are no external entities, no entity expansion and no
 * network or file access. Only the five predefined entities and numeric references are decoded.
 * Names lose their namespace prefix. Depth and node count are capped.
 */
export interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  /** Text directly inside the element, trimmed. */
  text: string;
}

export class XmlError extends Error {}

export interface XmlLimits {
  maxDepth: number;
  maxNodes: number;
}

const DEFAULT_LIMITS: XmlLimits = { maxDepth: 64, maxNodes: 200_000 };

function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);?/g, (m, e: string) => {
    if (!m.endsWith(";")) throw new XmlError("Bad entity reference");
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "amp") return "&";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new XmlError("Bad character reference");
    return String.fromCodePoint(cp);
  });
}

const local = (n: string) => n.slice(n.indexOf(":") + 1);
const bad = (m: string): never => {
  throw new XmlError(m);
};

export function parseXmlSafe(input: string, limits: XmlLimits = DEFAULT_LIMITS): XNode {
  const s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  let i = 0;
  let nodes = 0;
  let root: XNode | undefined;
  // Text is kept already decoded, in pieces, so CDATA is not decoded twice.
  const stack: { node: XNode; text: string[] }[] = [];
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    const textEnd = lt < 0 ? s.length : lt;
    if (textEnd > i) {
      const raw = s.slice(i, textEnd);
      if (stack.length) stack[stack.length - 1]!.text.push(decode(raw));
      else if (raw.trim()) bad("Text outside the root element");
    }
    if (lt < 0) break;
    i = lt;
    if (s.startsWith("<!--", i)) {
      const e = s.indexOf("-->", i + 4);
      if (e < 0) bad("Unclosed comment");
      i = e + 3;
    } else if (s.startsWith("<![CDATA[", i)) {
      const e = s.indexOf("]]>", i + 9);
      if (e < 0 || !stack.length) bad("Bad CDATA");
      stack[stack.length - 1]!.text.push(s.slice(i + 9, e));
      i = e + 3;
    } else if (s.startsWith("<?", i)) {
      const e = s.indexOf("?>", i + 2);
      if (e < 0) bad("Unclosed processing instruction");
      i = e + 2;
    } else if (s.startsWith("<!", i)) {
      bad("DOCTYPE and ENTITY declarations are not allowed");
    } else if (s.startsWith("</", i)) {
      const e = s.indexOf(">", i);
      if (e < 0) bad("Unclosed tag");
      const name = local(s.slice(i + 2, e).trim());
      const top = stack.pop();
      if (!top || top.node.name !== name) bad(`Unexpected </${name}>`);
      top!.node.text = top!.text.join("").trim();
      i = e + 1;
    } else {
      // A start tag: find its end, outside quotes.
      let j = i + 1;
      let q = "";
      for (; j < s.length; j++) {
        const c = s[j]!;
        if (q) {
          if (c === q) q = "";
        } else if (c === '"' || c === "'") q = c;
        else if (c === ">") break;
      }
      if (j >= s.length) bad("Unclosed tag");
      let body = s.slice(i + 1, j);
      const selfClose = body.endsWith("/");
      if (selfClose) body = body.slice(0, -1);
      const m = /^([^\s/>]+)([\s\S]*)$/.exec(body);
      if (!m) return bad("Empty tag name");
      const attrs: Record<string, string> = {};
      const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      const rest = m[2]!;
      for (const a of rest.matchAll(re)) {
        const k = a[1]!;
        if (k === "xmlns" || k.startsWith("xmlns:")) continue;
        attrs[local(k)] = decode(a[2] ?? a[3] ?? "");
      }
      if (rest.replace(re, "").trim()) bad("Bad attribute");
      if (++nodes > limits.maxNodes) bad("The XML has too many elements");
      const node: XNode = { name: local(m[1]!), attrs, children: [], text: "" };
      const parent = stack[stack.length - 1];
      if (parent) parent.node.children.push(node);
      else if (root) bad("More than one root element");
      else root = node;
      if (!selfClose) {
        if (stack.length >= limits.maxDepth) bad("The XML is nested too deeply");
        stack.push({ node, text: [] });
      }
      i = j + 1;
    }
  }
  if (stack.length) bad("Unclosed element");
  if (!root) bad("No root element");
  return root!;
}

export const child = (n: XNode | undefined, name: string): XNode | undefined => n?.children.find((c) => c.name === name);
export const childrenOf = (n: XNode | undefined, name: string): XNode[] => n?.children.filter((c) => c.name === name) ?? [];
export const childText = (n: XNode | undefined, name: string): string | undefined => child(n, name)?.text;
