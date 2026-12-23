#!/usr/bin/env node
/**
 * Builds the user guide for the web (/docs) from docs/user/*.md: one static page per guide page,
 * with the sidebar of docs/user/README.md (its "## group" headings and "- [title](page.md)" lines),
 * an "On this page" list, previous / next links, search, "Edit on GitHub" and "Copy as Markdown".
 * Used by the Cloudflare web build (scripts/build-web.mjs); release builds of the app do not
 * contain it.
 *
 *   node scripts/build-docs.mjs apps/desktop/dist/docs
 *
 * Output: index.html (README.md), <slug>.html and <slug>.md (the source, for Copy as Markdown),
 * docs.css, docs.js, search.json. Workers Static Assets serves <slug>.html at /docs/<slug>.
 * The pages are made from the repository's own Markdown at build time: no Markdown runs in the browser.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Marked } from "marked";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DOCS_SRC = "docs/user";
export const REPO_URL = "https://github.com/thanhtranarch/t3lab_harness";
const BRANCH = "main";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A heading's anchor id, as GitHub makes it: lower case, punctuation dropped, spaces to "-". */
export function slugify(text) {
  return text.toLowerCase().trim().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

/** Plain text of inline Markdown (for titles, the table of contents and search). */
const plain = (md) => md.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "").trim();

/**
 * The sidebar from README.md: groups in order, each with its pages. Lines without a link
 * ("(not written yet)") are left out. The first link of a line is the page.
 */
export function readNav(readme) {
  const groups = [];
  for (const line of readme.split(/\r?\n/)) {
    const g = /^##\s+(.+)$/.exec(line);
    if (g) {
      groups.push({ title: plain(g[1]), pages: [] });
      continue;
    }
    const item = /^\s*[-*]\s+\[([^\]]+)\]\(([a-z0-9-]+)\.md(?:#[^)]*)?\)/i.exec(line);
    if (item && groups.length) groups.at(-1).pages.push({ slug: item[2], label: plain(item[1]) });
  }
  return groups.filter((g) => g.pages.length);
}

/** Where a link in docs/user/<page>.md points on the web. */
export function webLink(href, slugs) {
  if (/^([a-z]+:|#|\/\/)/i.test(href)) return href;
  const [path, hash] = href.split("#");
  const target = posix.normalize(posix.join(DOCS_SRC, path)).replace(/\/$/, "");
  const m = new RegExp(`^${DOCS_SRC}/([a-z0-9-]+)\\.md$`, "i").exec(target);
  if (m && (slugs.has(m[1]) || m[1].toLowerCase() === "readme")) return `/docs${m[1].toLowerCase() === "readme" ? "/" : `/${m[1]}`}${hash ? `#${hash}` : ""}`;
  if (target.startsWith("..")) return href;
  // Anything else in the repository (architecture notes, the roadmap, code): on GitHub.
  const kind = /\.[a-z0-9]+$/i.test(target) ? "blob" : "tree";
  return `${REPO_URL}/${kind}/${BRANCH}/${target}${hash ? `#${hash}` : ""}`;
}

/** Renders one page: HTML, title, its h2 / h3 headings and its text for search. */
export function renderPage(md, slugs) {
  const headings = [];
  const seen = new Map();
  let title = "";
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        const label = plain(text);
        if (depth === 1 && !title) {
          title = label;
          return `<h1>${html}</h1>\n`;
        }
        let id = slugify(label) || "section";
        const n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        if (depth === 2 || depth === 3) headings.push({ depth, id, text: label });
        return `<h${depth} id="${esc(id)}"><a class="anchor" href="#${esc(id)}" aria-hidden="true" tabindex="-1">#</a>${html}</h${depth}>\n`;
      },
      link({ href, title: t, tokens }) {
        const to = webLink(href, slugs);
        const out = /^https?:\/\//i.test(to);
        return `<a href="${esc(to)}"${t ? ` title="${esc(t)}"` : ""}${out ? ' rel="noopener"' : ""}>${this.parser.parseInline(tokens)}</a>`;
      },
    },
  });
  // Wide tables scroll inside the column instead of widening the page.
  const html = marked.parse(md).replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
  const text = plain(md.replace(/```[\s\S]*?```/g, " ").replace(/^#.*$/gm, " ").replace(/\|/g, " ")).replace(/\s+/g, " ");
  return { html, title, headings, text };
}

/** The logo, taken from the product site so there is one copy of it. */
const ICON = (() => {
  const site = readFileSync(join(repo, "apps/site/index.html"), "utf8");
  return /<svg viewBox="14 15\.5 168 168"[\s\S]*?<\/svg>/.exec(site)?.[0] ?? "";
})();

function layout({ page, nav, prev, next, toc }) {
  const current = (slug) => (slug === page.slug ? ' aria-current="page"' : "");
  const href = (slug) => (slug ? `/docs/${slug}` : "/docs/");
  const side = [
    `<a class="side-home"${current("")} href="/docs/">User guide</a>`,
    ...nav.map((g) => `<section><h2>${esc(g.title)}</h2><ul>${g.pages.map((p) => `<li><a href="${href(p.slug)}"${current(p.slug)}>${esc(p.label)}</a></li>`).join("")}</ul></section>`),
  ].join("\n");
  const onPage = toc.length
    ? `<nav class="toc" aria-label="On this page"><h2>On this page</h2><ul>${toc.map((h) => `<li class="d${h.depth}"><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join("")}</ul></nav>`
    : "";
  const pager = [
    prev ? `<a class="prev" href="${href(prev.slug)}"><span>Previous</span>${esc(prev.label)}</a>` : "<span></span>",
    next ? `<a class="next" href="${href(next.slug)}"><span>Next</span>${esc(next.label)}</a>` : "<span></span>",
  ].join("");
  const src = `${DOCS_SRC}/${page.file}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(page.title)} · T3Lab Harness docs</title>
  <meta name="description" content="${esc(page.text.slice(0, 160))}" />
  <link rel="icon" href="/icons/icon.svg" type="image/svg+xml" />
  <link rel="icon" href="/icons/icon-192.png" type="image/png" sizes="192x192" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
  <meta property="og:image" content="/img/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;600&family=JetBrains+Mono:wght@400&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/tokens.css" />
  <link rel="stylesheet" href="/docs/docs.css" />
  <script src="/docs/docs.js" defer></script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="top">
    <a class="brand" href="/">${ICON}<span>T3Lab Harness</span></a>
    <span class="crumb">Docs</span>
    <button type="button" class="search-open" data-search-open aria-label="Search the docs (/ or Ctrl K)">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>
      <span>Search</span><kbd>/</kbd>
    </button>
    <nav class="top-links" aria-label="Site">
      <a href="/demo">Demo</a>
      <a href="${REPO_URL}/releases/latest" rel="noopener">Download</a>
    </nav>
  </header>
  <div class="shell">
    <details class="side-menu"><summary>Menu</summary><nav class="side" aria-label="User guide">${side}</nav></details>
    <nav class="side side-wide" aria-label="User guide">${side}</nav>
    <main id="main">
      <article class="doc" data-md="${esc(href(page.slug).replace(/\/$/, "/index"))}.md">
${page.html}
      </article>
      <nav class="pager" aria-label="Previous and next page">${pager}</nav>
      <footer class="doc-foot">
        <a href="${REPO_URL}/blob/${BRANCH}/${src}" rel="noopener">Edit on GitHub</a>
        <button type="button" data-copy-md>Copy as Markdown</button>
        <a href="${href(page.slug).replace(/\/$/, "/index")}.md">View as Markdown</a>
        <a href="#main">Scroll to top</a>
      </footer>
    </main>
    ${onPage}
  </div>
  <div class="search" data-search hidden>
    <div class="search-box" role="dialog" aria-modal="true" aria-label="Search the docs">
      <input type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false" />
      <ul role="listbox" aria-label="Results"></ul>
      <p class="search-hint"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>↵</kbd> open · <kbd>Esc</kbd> close</p>
    </div>
  </div>
</body>
</html>
`;
}

/** Builds the guide into `out`. Returns the pages (for tests). */
export function buildDocs(out, src = join(repo, DOCS_SRC)) {
  mkdirSync(out, { recursive: true });
  const readme = readFileSync(join(src, "README.md"), "utf8");
  const files = readdirSync(src).filter((f) => f.endsWith(".md") && f !== "README.md").map((f) => basename(f, ".md"));
  const nav = readNav(readme).map((g) => ({ ...g, pages: g.pages.filter((p) => files.includes(p.slug)) })).filter((g) => g.pages.length);
  // Pages the index does not list still get built, under "More".
  const listed = new Set(nav.flatMap((g) => g.pages.map((p) => p.slug)));
  const more = files.filter((f) => !listed.has(f)).sort();
  const slugs = new Set(files);
  const pages = [{ slug: "", file: "README.md" }, ...nav.flatMap((g) => g.pages.map((p) => ({ slug: p.slug, file: `${p.slug}.md` }))), ...more.map((f) => ({ slug: f, file: `${f}.md` }))];
  const rendered = pages.map((p) => {
    const md = readFileSync(join(src, p.file), "utf8");
    return { ...p, md, ...renderPage(md, slugs) };
  });
  if (more.length) nav.push({ title: "More", pages: more.map((slug) => ({ slug, label: rendered.find((r) => r.slug === slug).title || slug })) });
  const order = [{ slug: "", label: "User guide" }, ...nav.flatMap((g) => g.pages)];
  for (const page of rendered) {
    const at = order.findIndex((o) => o.slug === page.slug);
    const name = page.slug || "index";
    writeFileSync(join(out, `${name}.html`), layout({ page, nav, prev: order[at - 1], next: order[at + 1], toc: page.headings }));
    writeFileSync(join(out, `${name}.md`), page.md);
  }
  const group = (slug) => nav.find((g) => g.pages.some((p) => p.slug === slug))?.title ?? "";
  writeFileSync(join(out, "search.json"), JSON.stringify(rendered.map((r) => ({
    slug: r.slug, title: r.title, group: group(r.slug), headings: r.headings.map((h) => ({ id: h.id, text: h.text })), text: r.text.slice(0, 20_000),
  }))));
  for (const f of ["docs.css", "docs.js"]) cpSync(join(repo, "apps/site/docs", f), join(out, f));
  console.log(`Docs written to ${out} (${rendered.length} pages)`);
  return rendered;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = process.argv[2];
  // An option is not a folder name: `--help` once made a folder with that name.
  if (arg?.startsWith("-")) {
    const help = arg === "--help" || arg === "-h";
    (help ? console.log : console.error)(`${help ? "" : `Unknown option: ${arg}\n`}Usage: node scripts/build-docs.mjs [output folder]   (default: apps/desktop/dist/docs)`);
    process.exit(help ? 0 : 1);
  }
  const out = resolve(arg ?? join(repo, "apps/desktop/dist/docs"));
  if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
  buildDocs(out);
}
