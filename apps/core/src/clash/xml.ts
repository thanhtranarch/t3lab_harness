/**
 * A small XML reader for clash reports: elements, attributes, text, CDATA and the five
 * predefined entities plus numeric ones. No DTDs, no external entities (so no XXE).
 */
import { decodeEntities, scanXmlDoc } from "../util/xmlScan.js";

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (all pieces joined). */
  text: string;
  /** Text pieces and child elements in document order. */
  content: (string | XmlNode)[];
}

export { decodeEntities };

/** HTML elements that have no end tag. */
const VOID = new Set(["br", "img", "meta", "link", "hr", "input", "col", "area", "base", "wbr", "source"]);

/** Shared by every leaf node, replaced by an own array when the first child or text piece arrives. */
const NONE: never[] = Object.freeze([]) as unknown as never[];

const RAW_TEXT: ReadonlySet<string> = new Set(["script", "style"]);

/** Hooks for reading a huge file as a stream of subtrees, so the whole tree is never in memory at once. */
export interface XmlHooks {
  /** An element was opened (its attributes are known, its children are not). */
  open?(node: XmlNode): void;
  /**
   * An element was closed. `ancestors` run from the root to its parent. Return true to take it out of
   * the tree once handled: it is then not a child of its parent and can be freed.
   */
  close?(node: XmlNode, ancestors: readonly XmlNode[]): boolean;
}

/** Parses XML; with `html`, void elements need no end tag and script / style bodies are skipped. */
export function parseXml(src: string, html = false, hooks?: XmlHooks): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "", content: [] };
  const stack: XmlNode[] = [root];
  let top = root;
  // The element just closed is the last child and the last content piece of its parent.
  const detach = (parent: XmlNode) => {
    parent.children.pop();
    parent.content.pop();
  };
  scanXmlDoc(
    src,
    {
      text(t) {
        top.text += t;
        if (top.content === NONE) top.content = [t];
        else top.content.push(t);
      },
      open(name, attrs, selfClose) {
        const node: XmlNode = { name, attrs, children: NONE, text: "", content: NONE };
        if (top.children === NONE) top.children = [node];
        else top.children.push(node);
        if (top.content === NONE) top.content = [node];
        else top.content.push(node);
        if (!selfClose && !(html && VOID.has(name)) && !(html && RAW_TEXT.has(name))) {
          stack.push(node);
          top = node;
          hooks?.open?.(node);
        } else if (hooks) {
          hooks.open?.(node);
          if (hooks.close?.(node, stack)) detach(top);
        }
      },
      close(name) {
        // Close up to the matching element; a stray end tag is ignored.
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k]!.name === name) {
            const node = stack[k]!;
            stack.length = k;
            top = stack[k - 1]!;
            if (hooks?.close?.(node, stack) && top.children.length && top.children[top.children.length - 1] === node) detach(top);
            return;
          }
        }
      },
    },
    html ? { lower: true, rawText: RAW_TEXT } : { lower: true },
  );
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
const BLOCK = new Set(["p", "div", "tr", "li"]);
function walkText(x: XmlNode): string {
  let out = "";
  for (const c of x.content) out += typeof c === "string" ? c : c.name === "br" ? "\n" : BLOCK.has(c.name) ? `\n${walkText(c)}\n` : walkText(c);
  return out;
}
/** Text that the whitespace clean-up below would not change. */
const PLAIN = /^[^\t\r\f\n\u00a0]*$/;

/** Text of a node and its children (HTML cells with <br>, <b>…). */
export function allText(n: XmlNode | undefined): string {
  if (!n) return "";
  // A leaf (the usual case in XML reports): its text pieces are already joined.
  const t = n.children.length === 0 ? n.text : walkText(n);
  if (PLAIN.test(t) && t.indexOf("  ") < 0) return t.trim();
  return t.replace(/[ \t\r\f\u00a0]+/g, " ").replace(/ *\n\s*/g, "\n").trim();
}
