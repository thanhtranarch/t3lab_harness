import { describe, expect, it } from "vitest";
import { parseXml } from "../src/clash/xml.js";
import { markdownTable, scanXml, tableGroups } from "../src/knowledge/office.js";
import { decodeEntities, scanXmlDoc, type XmlScanOptions } from "../src/util/xmlScan.js";

/** Events as strings: <a k=v> open, <a/> self-closing, </a> close, "t" text. */
function events(src: string, opts?: XmlScanOptions): string[] {
  const out: string[] = [];
  scanXmlDoc(
    src,
    {
      open: (name, attrs, selfClose) => out.push(`<${name}${Object.entries(attrs).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("")}${selfClose ? "/" : ""}>`),
      close: (name) => out.push(`</${name}>`),
      text: (t) => out.push(JSON.stringify(t)),
    },
    opts,
  );
  return out;
}

describe("xmlScan", () => {
  it("reports open, close and text in document order", () => {
    expect(events("<a><b>hi</b>there</a>")).toEqual(["<a>", "<b>", '"hi"', "</b>", '"there"', "</a>"]);
  });

  it("decodes the predefined entities, nbsp and numeric references; unknown ones stay", () => {
    expect(decodeEntities("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#65;&#x42; &nbsp;|&foo; &#0; &#x110000;")).toBe("a & b <c> \"d\" 'e' AB  |&foo; &#0; &#x110000;");
    expect(events("<a>x &amp; y</a>")).toEqual(["<a>", '"x & y"', "</a>"]);
    expect(events('<a t="1 &lt; 2"/>')).toEqual(['<a t="1 < 2"/>']);
  });

  it("passes CDATA through raw, without decoding", () => {
    expect(events("<a><![CDATA[1 < 2 &amp; <b>]]></a>")).toEqual(["<a>", '"1 < 2 &amp; <b>"', "</a>"]);
    expect(events("<a>x<![CDATA[y]]>z</a>")).toEqual(["<a>", '"x"', '"y"', '"z"', "</a>"]);
  });

  it("reports self-closing tags once, with no close event", () => {
    expect(events("<a><b/><c x='1' /></a>")).toEqual(["<a>", "<b/>", '<c x="1"/>', "</a>"]);
  });

  it("reads attributes with single quotes, double quotes, a > inside quotes, no quotes and no value", () => {
    expect(events(`<a x="1" y='two' z="a>b" w='say "hi"' q=7 flag>`)).toEqual(['<a x="1" y="two" z="a>b" w="say \\"hi\\"" q="7" flag="">']);
    expect(events("<br class=x/>text")).toEqual(['<br class="x"/>', '"text"']);
    expect(events('<a  x = "1"\n\ty\n=\n\'2\'  >')).toEqual(['<a x="1" y="2">']);
  });

  it("skips comments, processing instructions and declarations", () => {
    expect(events('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><!-- <b>no</b> --><a>t</a>')).toEqual(["<a>", '"t"', "</a>"]);
  });

  it("never expands an entity declared in a DOCTYPE", () => {
    const e = events('<!DOCTYPE a SYSTEM "file:///etc/passwd"><a>&xxe;</a>');
    expect(e).toEqual(["<a>", '"&xxe;"', "</a>"]);
  });

  it("can strip the namespace prefix and lower-case names", () => {
    expect(events('<w:P w:Val="1" xmlns:w="u"></w:P>', { stripPrefix: true })).toEqual(['<P Val="1" w="u">', "</P>"]);
    expect(events('<W:P W:Val="1"></W:P>', { lower: true })).toEqual(['<w:p w:val="1">', "</w:p>"]);
    expect(events('<A:B C:D="1">', { lower: true, stripPrefix: true })).toEqual(['<b d="1">']);
  });

  it("skips the body of raw-text elements", () => {
    const raw = new Set(["script"]);
    expect(events("<p>a</p><script>if (a < b && c > d) { x = '</p>'; }</script><p>b</p>", { rawText: raw })).toEqual(["<p>", '"a"', "</p>", "<script>", "<p>", '"b"', "</p>"]);
    expect(events("<SCRIPT>1 < 2</SCRIPT>ok", { rawText: raw, lower: true })).toEqual(["<script>", '"ok"']);
    expect(events("<script>never closed", { rawText: raw })).toEqual(["<script>"]);
  });

  it("does not throw on malformed input and keeps what it can read", () => {
    expect(events("a < b")).toEqual(['"a "', '"<"', '" b"']);
    expect(events("<1>x")).toEqual(['"<"', '"1>x"']);
    expect(events('<a x="unterminated>text</a>')).toEqual(['"<"', '"a x=\\"unterminated>text"', "</a>"]);
    expect(events("<a")).toEqual(['"<"', '"a"']);
    expect(events("<a><!-- open")).toEqual(["<a>"]);
    expect(events("<a><![CDATA[open")).toEqual(["<a>", '"open"']);
    expect(events("<a></a")).toEqual(["<a>"]);
    expect(events("</a></b>x")).toEqual(["</a>", "</b>", '"x"']);
    expect(events("")).toEqual([]);
    expect(events("﻿<a/>")).toEqual(["<a/>"]);
  });

  it("scans a large document without recursion", () => {
    const n = 100_000;
    const deep = "<a>".repeat(n) + "x" + "</a>".repeat(n);
    expect(events(deep).length).toBe(2 * n + 1);
  });
});

describe("scanXml (Office)", () => {
  it("gives local names, close flags and decoded attributes", () => {
    const seen: string[] = [];
    scanXml('<w:p w:rsid="a&amp;b"><w:r/></w:p>', (t) => seen.push(`${t.close ? "/" : ""}${t.name}${t.selfClose ? "/" : ""}:${JSON.stringify(t.attrs)}`), (x) => seen.push(`t:${x}`));
    expect(seen).toEqual(['p:{"rsid":"a&b"}', "r/:{}", "/p:{}"]);
  });
});

describe("parseXml (clash)", () => {
  it("builds the tree with text, content order and lower-case names", () => {
    const doc = parseXml('<A x="1"><B>one<C/>two</B><b>3</b></A>');
    const a = doc.children[0]!;
    expect(a.name).toBe("a");
    expect(a.attrs).toEqual({ x: "1" });
    expect(a.children.map((c) => c.name)).toEqual(["b", "b"]);
    expect(a.children[0]!.text).toBe("onetwo");
    expect(a.children[0]!.content.map((c) => (typeof c === "string" ? c : c.name))).toEqual(["one", "c", "two"]);
  });

  it("ignores stray end tags and closes up to the matching element", () => {
    const doc = parseXml("<a><b><c>x</a>y</b></zz><d/>");
    expect(doc.children.map((c) => c.name)).toEqual(["a", "d"]);
    expect(doc.children[0]!.children[0]!.children[0]!.text).toBe("x");
  });

  it("can take finished elements out of the tree", () => {
    const seen: string[] = [];
    const doc = parseXml("<r><item>1</item><item>2</item><keep/></r>", false, {
      close(node) {
        if (node.name !== "item") return false;
        seen.push(node.text);
        return true;
      },
    });
    expect(seen).toEqual(["1", "2"]);
    expect(doc.children[0]!.children.map((c) => c.name)).toEqual(["keep"]);
    expect(doc.children[0]!.content.length).toBe(1);
  });
});

/** The table splitter as it was before the length was worked out from cell lengths: the reference. */
function tableGroupsRef(header: string[], rows: string[][], maxChars: number) {
  const out: { text: string; from: number; to: number }[] = [];
  let from = 0;
  while (from < rows.length || (from === 0 && !rows.length)) {
    let to = from;
    let text = markdownTable(header, rows.slice(from, from + 1));
    while (to + 1 < rows.length) {
      const next = markdownTable(header, rows.slice(from, to + 2));
      if (next.length > maxChars) break;
      text = next;
      to++;
    }
    out.push({ text: text.slice(0, maxChars), from, to });
    from = to + 1;
    if (!rows.length) break;
  }
  return out;
}

describe("tableGroups", () => {
  it("gives the same groups as rebuilding the table for each row", () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const cell = () => ["", "a", "door", "A | B", "  spaced   out ", "Việt Nam", "x".repeat(rnd(40))][rnd(7)]!;
    for (let trial = 0; trial < 300; trial++) {
      const header = Array.from({ length: rnd(5) }, cell);
      const rows = Array.from({ length: rnd(30) }, () => Array.from({ length: rnd(7) }, cell));
      const maxChars = [10, 60, 150, 400, 3200][rnd(5)]!;
      expect(tableGroups(header, rows, maxChars)).toEqual(tableGroupsRef(header, rows, maxChars));
    }
  });
});
