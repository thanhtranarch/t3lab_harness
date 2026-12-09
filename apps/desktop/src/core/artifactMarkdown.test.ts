import { describe, expect, it } from "vitest";
import { ARTIFACT_MD_TAGS, markdownToHtml } from "./artifactMarkdown";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Every tag in the output is one of the allowed set; the only attributes are class="link" and a data `src`. */
const TAG_OK = new RegExp(
  `^(?:</?(?:${ARTIFACT_MD_TAGS.filter((t) => t !== "img").join("|")})>|<span class="link">|<img src="data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}">)$`,
);

function expectSafe(html: string): void {
  const tags = html.match(/<[^>]*>?/g) ?? [];
  for (const tag of tags) expect(tag, `tag ${tag}`).toMatch(TAG_OK);
  // No "<" outside those tags, so nothing can open a tag the regex did not see.
  expect(html.split("<").length - 1).toBe(tags.length);
  // Quotes appear only inside the allowed attributes.
  const outside = html.replace(/<[^>]*>/g, "");
  expect(outside).not.toMatch(/["'<>]/);
}

const ATTACKS: string[] = [
  "<script>alert(1)</script>",
  "<SCRIPT SRC=//evil.example/x.js></SCRIPT>",
  "<img src=x onerror=alert(1)>",
  '<img src="x" onerror="alert(1)">',
  "<svg onload=alert(1)>",
  "<iframe src=javascript:alert(1)></iframe>",
  "<a href=\"javascript:alert(1)\">click</a>",
  "[click](javascript:alert(1))",
  "[click](JaVaScRiPt:alert(1))",
  "[click](  javascript:alert(1) \"title\")",
  "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "![x](javascript:alert(1))",
  "![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+)",
  "![x](data:image/svg+xml,<svg onload=alert(1)>)",
  '![x](data:image/png;base64,AAAA" onerror="alert(1))',
  "![x](data:image/png;base64,AAAA onerror=alert(1))",
  "![x](http://evil.example/track.png)",
  "![x](//evil.example/a.png)",
  "<div style=\"background:url(http://evil.example)\">x</div>",
  "<style>body{background:url(http://evil.example)}</style>",
  "<meta http-equiv=refresh content=\"0;url=http://evil.example\">",
  "<form action=http://evil.example><input name=k></form>",
  "<object data=x.swf></object><embed src=x>",
  "<base href=http://evil.example/>",
  "<link rel=prefetch href=http://evil.example>",
  "&lt;script&gt;alert(1)&lt;/script&gt;",
  "&#x3C;script&#x3E;alert(1)",
  "[a](<javascript:alert(1)>)",
  "<http://evil.example>",
  "**<b onclick=alert(1)>bold</b>**",
  "_<i onmouseover=alert(1)>it</i>_",
  "`<script>alert(1)</script>`",
  "```\n<script>alert(1)</script>\n```",
  "```html onload=x\n<img src=x onerror=alert(1)>",
  "````\n```\n<script>x</script>",
  "| a | b |\n|---|---|\n| <script>x</script> | <img src=x onerror=y> |",
  "> <script>alert(1)</script>\n> > <iframe>",
  "- <script>x</script>\n  - <img onerror=y>",
  "# <h1 onclick=x>title</h1>",
  "\\<script>alert(1)\\</script>",
  "<scr<script>ipt>alert(1)</script>",
  "\0<script>\0alert(1)",
  "<!-- --><script>x</script><![CDATA[x]]>",
  "[**x**](javascript:alert(1)) and ![![x](javascript:1)](javascript:2)",
  "'\"><script>alert(1)</script>",
];

describe("markdownToHtml: hostile input", () => {
  it("has at least 40 attack strings", () => {
    expect(ATTACKS.length).toBeGreaterThanOrEqual(40);
  });

  it.each(ATTACKS.map((a, k) => [k, a] as const))("attack %i gives only allowed tags", (_, attack) => {
    const html = markdownToHtml(attack);
    expectSafe(html);
    const tags = (html.match(/<[^>]*>/g) ?? []).join("");
    expect(tags).not.toMatch(/<(?:script|iframe|svg|a|style|meta|form|input|object|embed|base|link|div|b|i)[\s>/]/i);
    expect(tags).not.toMatch(/\son\w+=|href|javascript:/i);
  });

  it("shows raw HTML as text", () => {
    expect(markdownToHtml("<script>alert(1)</script>")).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    expect(markdownToHtml("a & b \"c\" 'd'")).toBe("<p>a &amp; b &quot;c&quot; &#39;d&#39;</p>");
  });

  it("turns links into text spans with the URL visible", () => {
    expect(markdownToHtml("[click](javascript:alert(1))")).toBe('<p><span class="link">click (javascript:alert(1)</span>)</p>');
    expect(markdownToHtml("see [docs](https://example.com/a?b=1&c=2)")).toBe(
      '<p>see <span class="link">docs (https://example.com/a?b=1&amp;c=2)</span></p>',
    );
  });

  it("keeps only raster data images", () => {
    expect(markdownToHtml(`![dot](${PNG})`)).toBe(`<p><img src="${PNG}"></p>`);
    expect(markdownToHtml("![x](data:image/svg+xml;base64,PHN2Zz4=)")).toBe('<p><span class="link">x (data:image/svg+xml;base64,PHN2Zz4=)</span></p>');
    expect(markdownToHtml("![x](https://example.com/a.png)")).toBe('<p><span class="link">x (https://example.com/a.png)</span></p>');
  });

  it("stays fast on input built to make patterns backtrack", () => {
    const inputs = [
      " *x".repeat(60_000),
      " **x".repeat(50_000),
      "[".repeat(200_000),
      "![a](".repeat(40_000),
      "`a ``".repeat(40_000),
      "> ".repeat(50_000) + "x",
      "- ".repeat(50_000) + "x",
      Array.from({ length: 2000 }, (_, k) => " ".repeat(k * 2) + "- x").join("\n"),
      "_a".repeat(100_000),
    ];
    for (const input of inputs) {
      const t0 = performance.now();
      const html = markdownToHtml(input);
      // Catastrophic backtracking takes minutes on these inputs; the margin
      // leaves room for slow shared CI runners.
      expect(performance.now() - t0).toBeLessThan(5000);
      expectSafe(html);
    }
    // Nine large inputs on a busy CI runner can pass the default 5 s for the whole test.
  }, 60_000);
});

describe("markdownToHtml: Markdown", () => {
  it("renders a table", () => {
    const md = "| Door | Rating |\n|:-----|------:|\n| D-104 | EI30 |\n| D-105 | **EI60** |";
    expect(markdownToHtml(md)).toBe(
      "<table><thead><tr><th>Door</th><th>Rating</th></tr></thead>" +
        "<tbody><tr><td>D-104</td><td>EI30</td></tr><tr><td>D-105</td><td><strong>EI60</strong></td></tr></tbody></table>",
    );
  });

  it("pads short table rows and drops extra cells", () => {
    expect(markdownToHtml("a|b\n-|-\n1|\n1|2|3")).toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr></tbody></table>",
    );
  });

  it("renders a nested list", () => {
    const md = "- Level 1\n  - Doors\n  - Walls\n    1. Type A\n    2. Type B\n- Level 2";
    expect(markdownToHtml(md)).toBe(
      "<ul><li>Level 1<ul><li>Doors</li><li>Walls<ol><li>Type A</li><li>Type B</li></ol></li></ul></li><li>Level 2</li></ul>",
    );
  });

  it("renders a loose list with paragraphs", () => {
    expect(markdownToHtml("1. one\n\n2. two")).toBe("<ol><li><p>one</p></li><li><p>two</p></li></ol>");
  });

  it("renders headings, paragraphs, rules and quotes", () => {
    expect(markdownToHtml("# Title\n\nSome *text* here.\nSecond line.\n\n---\n\n> quoted **bold**\n> more")).toBe(
      "<h1>Title</h1><p>Some <em>text</em> here.\nSecond line.</p><hr><blockquote><p>quoted <strong>bold</strong>\nmore</p></blockquote>",
    );
    expect(markdownToHtml("### Three ###")).toBe("<h3>Three</h3>");
    expect(markdownToHtml("#nospace")).toBe("<p>#nospace</p>");
  });

  it("renders fenced and inline code without formatting inside", () => {
    expect(markdownToHtml("```ts\nconst a = 1 < 2 && **b**;\n```")).toBe("<pre><code>const a = 1 &lt; 2 &amp;&amp; **b**;\n</code></pre>");
    expect(markdownToHtml("use `a*b*c` and ``x ` y``")).toBe("<p>use <code>a*b*c</code> and <code>x ` y</code></p>");
    expect(markdownToHtml("~~~\ncode\n~~~")).toBe("<pre><code>code\n</code></pre>");
  });

  it("runs a broken fence to the end", () => {
    expect(markdownToHtml("text\n\n```\nnever closed\n# not a heading")).toBe("<p>text</p><pre><code>never closed\n# not a heading\n</code></pre>");
  });

  it("nests bold and italic and keeps unmatched markers as text", () => {
    expect(markdownToHtml("***both*** and __bold__ and _it_")).toBe("<p><strong><em>both</em></strong> and <strong>bold</strong> and <em>it</em></p>");
    expect(markdownToHtml("**a *b** c*")).toBe("<p><strong>a *b</strong> c*</p>");
    expect(markdownToHtml("snake_case_name and 2 * 3 * 4")).toBe("<p>snake_case_name and 2 * 3 * 4</p>");
    expect(markdownToHtml("\\*not em\\*")).toBe("<p>*not em*</p>");
  });

  it("keeps Vietnamese text", () => {
    expect(markdownToHtml("## Cửa chống cháy\n\n- Tầng 1: **EI30**")).toBe("<h2>Cửa chống cháy</h2><ul><li>Tầng 1: <strong>EI30</strong></li></ul>");
  });

  it("gives nothing for empty input", () => {
    expect(markdownToHtml("")).toBe("");
    expect(markdownToHtml("\n\n  \n")).toBe("");
  });
});
