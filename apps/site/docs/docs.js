// User guide on the web (/docs): search (/ or Ctrl K), "Copy as Markdown" and the active heading in "On this page".
(() => {
  const dialog = document.querySelector("[data-search]");
  const input = dialog?.querySelector("input");
  const list = dialog?.querySelector("ul");
  let index = null;
  let hits = [];
  let at = 0;

  const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const words = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
  const mark = (text, ws) => {
    let out = esc(text);
    for (const w of ws) out = out.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), "<mark>$1</mark>");
    return out;
  };
  const href = (slug, id) => `/docs/${slug}${id ? `#${id}` : ""}`;

  /** Pages and headings that contain every word; a title or heading hit ranks above a text hit. */
  function search(q) {
    const ws = words(q);
    if (!ws.length || !index) return [];
    const out = [];
    for (const p of index) {
      const all = `${p.title} ${p.group} ${p.headings.map((h) => h.text).join(" ")} ${p.text}`.toLowerCase();
      if (!ws.every((w) => all.includes(w))) continue;
      const title = p.title.toLowerCase();
      out.push({ score: ws.every((w) => title.includes(w)) ? 3 : 1, label: p.title, sub: p.group || "User guide", url: href(p.slug) });
      for (const h of p.headings) {
        const t = h.text.toLowerCase();
        if (ws.every((w) => t.includes(w) || title.includes(w))) out.push({ score: 2, label: h.text, sub: p.title, url: href(p.slug, h.id) });
      }
      if (out.at(-1)?.url === href(p.slug)) {
        const i = p.text.toLowerCase().indexOf(ws[0]);
        if (i >= 0) out.at(-1).sub = `${p.group ? `${p.group} · ` : ""}…${p.text.slice(Math.max(0, i - 40), i + 80)}…`;
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 30);
  }

  function draw() {
    const ws = words(input.value);
    hits = search(input.value);
    at = Math.min(at, Math.max(0, hits.length - 1));
    list.innerHTML = hits.length
      ? hits.map((h, i) => `<li role="option" aria-selected="${i === at}"><a href="${esc(h.url)}"><b>${mark(h.label, ws)}</b><small>${mark(h.sub, ws)}</small></a></li>`).join("")
      : input.value.trim() ? `<li class="empty">No page matches “${esc(input.value.trim())}”.</li>` : "";
  }

  async function open() {
    if (!dialog) return;
    dialog.hidden = false;
    input.value = "";
    draw();
    input.focus();
    if (!index) {
      try {
        index = await (await fetch("/docs/search.json")).json();
      } catch {
        index = [];
      }
      draw();
    }
  }
  const close = () => {
    if (dialog) dialog.hidden = true;
  };

  document.querySelectorAll("[data-search-open]").forEach((b) => b.addEventListener("click", open));
  dialog?.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  input?.addEventListener("input", () => {
    at = 0;
    draw();
  });
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "");
    if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      open();
      return;
    }
    if (!dialog || dialog.hidden) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length);
      draw();
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && hits[at]) {
      e.preventDefault();
      location.href = hits[at].url;
      close();
    }
  });

  // Copy as Markdown: the page's own source file.
  const copy = document.querySelector("[data-copy-md]");
  copy?.addEventListener("click", async () => {
    const src = document.querySelector("[data-md]")?.getAttribute("data-md");
    try {
      const text = await (await fetch(src)).text();
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Could not copy";
    }
    setTimeout(() => (copy.textContent = "Copy as Markdown"), 1800);
  });

  // On this page: mark the heading being read.
  const links = [...document.querySelectorAll(".toc a")];
  const heads = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
  if (heads.length && "IntersectionObserver" in window) {
    const seen = new Set();
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id);
      const first = heads.find((h) => seen.has(h.id));
      if (first) links.forEach((a) => a.classList.toggle("is-active", a.hash === `#${encodeURIComponent(first.id)}` || a.hash === `#${first.id}`));
    }, { rootMargin: "-64px 0px -60% 0px" });
    heads.forEach((h) => watch.observe(h));
  }
})();
