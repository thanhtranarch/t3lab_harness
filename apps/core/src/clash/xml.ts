/**
 * A small XML reader for clash reports: elements, attributes, text, CDATA and the five
 * predefined entities plus numeric ones. No DTDs, no external entities (so no XXE).
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (all pieces joined). */
  text: string;
  /** Text pieces and child elements in document order. */
  content: (string | XmlNode)[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML elements that have no end tag. */
const VOID = new Set(["br", "img", "meta", "link", "hr", "input", "col", "area", "base", "wbr", "source"]);

/** Parses XML; with `html`, void elements need no end tag and script / style bodies are skipped. */
export function parseXml(src: string, html = false): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "", content: [] };
  const addText = (t: string) => {
    if (!t) return;
    top().text += t;
    top().content.push(t);
  };
  const stack: XmlNode[] = [root];
  let i = 0;
  const top = () => stack[stack.length - 1]!;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      addText(decodeEntities(src.slice(i)));
      break;
    }
    if (lt > i) addText(decodeEntities(src.slice(i, lt)));
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end < 0 ? src.length : end + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      addText(src.slice(lt + 9, end < 0 ? src.length : end));
      i = end < 0 ? src.length : end + 3;
    } else if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (src.startsWith("<!", lt)) {
      // DOCTYPE and other declarations are skipped, never expanded.
      const end = src.indexOf(">", lt + 2);
      i = end < 0 ? src.length : end + 1;
    } else if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt);
      const name = src.slice(lt + 2, end < 0 ? src.length : end).trim().toLowerCase();
      // Close up to the matching element; a stray end tag is ignored.
      const at = stack.map((n) => n.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
      i = end < 0 ? src.length : end + 1;
    } else {
      const m = /^<([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/.exec(src.slice(lt, lt + 20000));
      if (!m) {
        addText("<");
        i = lt + 1;
        continue;
      }
      const node: XmlNode = { name: m[1]!.toLowerCase(), attrs: {}, children: [], text: "", content: [] };
      for (const a of m[2]!.matchAll(/([^\s=/>]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        node.attrs[a[1]!.toLowerCase()] = decodeEntities(a[3] ?? a[4] ?? a[5] ?? "");
      }
      top().children.push(node);
      top().content.push(node);
      i = lt + m[0].length;
      if (html && (node.name === "script" || node.name === "style")) {
        const end = src.toLowerCase().indexOf(`</${node.name}`, i);
        i = end < 0 ? src.length : src.indexOf(">", end) + 1 || src.length;
      } else if (!m[3] && !(html && VOID.has(node.name))) stack.push(node);
    }
  }
  return root;
}

export const child = (n: XmlNode | undefined, name: string) => n?.children.find((c) => c.name === name);
export const children = (n: XmlNode | undefined, name: string) => n?.children.filter((c) => c.name === name) ?? [];
/** All descendants with this name, depth first. */
export function descendants(n: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of n.children) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}
/** Text of a node and its children (HTML cells with <br>, <b>…). */
export function allText(n: XmlNode | undefined): string {
  if (!n) return "";
  const walk = (x: XmlNode): string => x.content.map((c) => (typeof c === "string" ? c : c.name === "br" ? "\n" : ["p", "div", "tr", "li"].includes(c.name) ? `\n${walk(c)}\n` : walk(c))).join("");
  return walk(n).replace(/[ \t\r\f\u00a0]+/g, " ").replace(/ *\n\s*/g, "\n").trim();
}
