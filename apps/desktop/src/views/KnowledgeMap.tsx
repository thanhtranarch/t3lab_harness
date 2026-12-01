import { knowledgeCitation, type KnowledgeBase, type KnowledgeChunk, type KnowledgeDocKind, type VectorMap, type VectorMapMethod, type VectorMapPoint, type VectorProbe } from "@t3lab/protocol";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { formatDuration, useT, t } from "../i18n";
import { Lead } from "./Sections";
import { Segmented } from "./Segmented";

/** Categorical colours in the design system's order; red is for errors only, so it is left out. */
export const PALETTE = ["var(--t3-data-1)", "var(--t3-data-4)", "var(--t3-data-3)", "var(--t3-data-6)", "var(--t3-data-5)", "var(--t3-data-7)", "var(--t3-data-2)"];
const OTHER = "var(--t3-data-neutral)";
const KIND_COLOR: Record<KnowledgeDocKind, string> = { pdf: PALETTE[0]!, docx: PALETTE[1]!, xlsx: PALETTE[2]!, text: PALETTE[3]!, web: PALETTE[4]!, dxf: PALETTE[5]!, ifc: PALETTE[6]! };
const KIND_LABEL: Record<KnowledgeDocKind, string> = { pdf: "PDF", docx: "Word", xlsx: "Excel", text: "Text", web: "Web page", dxf: "DXF", ifc: "IFC" };
const kindLabel = (k: KnowledgeDocKind) => (k === "text" ? t("dwg.text") : k === "web" ? t("kb.nWeb") : KIND_LABEL[k]);

export type ColorBy = "document" | "type" | "cluster";

const W = 640;
const H = 420;
const PAD = 24;

/** Map coordinates to the drawing box, keeping the aspect ratio (distances mean something). */
export function mapScale(points: { x: number; y: number }[], extra: { x: number; y: number }[] = []) {
  const all = [...points, ...extra];
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const k = Math.min(W - 2 * PAD, H - 2 * PAD) / span;
  const ox = PAD + (W - 2 * PAD - (x1 - x0) * k) / 2;
  const oy = PAD + (H - 2 * PAD - (y1 - y0) * k) / 2;
  return { sx: (x: number) => ox + (x - x0) * k, sy: (y: number) => H - (oy + (y - y0) * k), k };
}

/** Legend entries and a colour per point. Documents past the palette share the neutral colour. */
export function colours(map: VectorMap, by: ColorBy): { legend: { label: string; color: string; n: number }[]; of: (p: VectorMapPoint) => string } {
  const count = new Map<string, number>();
  const keyOf = (p: VectorMapPoint) => (by === "document" ? p.documentId : by === "cluster" ? String(p.cluster) : (map.documents.find((d) => d.id === p.documentId)?.kind ?? "text"));
  for (const p of map.points) count.set(keyOf(p), (count.get(keyOf(p)) ?? 0) + 1);
  const keys = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)!);
  const color = new Map<string, string>();
  keys.forEach((k, i) => color.set(k, by === "type" ? KIND_COLOR[k as KnowledgeDocKind] ?? OTHER : (PALETTE[i] ?? OTHER)));
  const name = (k: string) => (by === "document" ? (map.documents.find((d) => d.id === k)?.path.split("/").pop() ?? k) : by === "cluster" ? t("vm.cluster", { n: Number(k) + 1 }) : KIND_LABEL[k as KnowledgeDocKind] ? kindLabel(k as KnowledgeDocKind) : k);
  const legend = keys.slice(0, PALETTE.length).map((k) => ({ label: name(k), color: color.get(k)!, n: count.get(k)! }));
  const rest = keys.slice(PALETTE.length).reduce((n, k) => n + count.get(k)!, 0);
  if (rest && by !== "type") legend.push({ label: `${keys.length - PALETTE.length} more`, color: OTHER, n: rest });
  return { legend, of: (p) => color.get(keyOf(p)) ?? OTHER };
}

const cite = (map: VectorMap, p: Pick<VectorMapPoint, "documentId" | "page" | "line" | "range">) => knowledgeCitation({ path: map.documents.find((d) => d.id === p.documentId)?.path ?? "?", page: p.page, line: p.line, range: p.range });

/** The scatter (SVG, no chart library): points, the probe and its ranked neighbours and hits. */
export function MapPlot({ map, colorBy, probe, hover, selected, onHover, onSelect }: {
  map: VectorMap; colorBy: ColorBy; probe?: VectorProbe | undefined; hover?: number | undefined; selected?: number | undefined;
  onHover?: (id: number | undefined) => void; onSelect?: (id: number) => void;
}) {
  const t = useT();
  const s = useMemo(() => mapScale(map.points, probe ? [probe] : []), [map, probe]);
  const c = useMemo(() => colours(map, colorBy), [map, colorBy]);
  const byId = useMemo(() => new Map(map.points.map((p) => [p.chunkId, p])), [map]);
  const outliers = useMemo(() => new Set(map.hints.outliers), [map]);
  const near = new Map((probe?.neighbours ?? []).map((n) => [n.chunkId, n.rank]));
  const hits = new Map((probe?.hybrid ?? []).map((h) => [h.chunkId, h.rank]));
  const axis = map.method === "pca" ? ["PC 1", "PC 2"].map((a, i) => `${a}${map.explained?.[i] !== undefined ? ` (${Math.round(map.explained[i]! * 100)}%)` : ""}`) : ["UMAP 1", "UMAP 2"];
  // The nearest point to the pointer, so 20,000 points need no handler each.
  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const y = ((e.clientY - r.top) / r.height) * H;
    let best: number | undefined;
    let d = 12 * 12;
    for (const p of map.points) {
      const dx = s.sx(p.x) - x;
      const dy = s.sy(p.y) - y;
      if (dx * dx + dy * dy < d) [d, best] = [dx * dx + dy * dy, p.chunkId];
    }
    return best;
  };
  const hp = hover !== undefined ? byId.get(hover) : undefined;
  return (
    <div className="vm-plot">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("vm.aria", { n: map.points.length, method: map.method.toUpperCase() })} onMouseMove={(e) => onHover?.(pick(e))} onMouseLeave={() => onHover?.(undefined)} onClick={(e) => { const id = pick(e); if (id !== undefined) onSelect?.(id); }}>
        <rect x={0} y={0} width={W} height={H} className="vm-bg" />
        <text x={W / 2} y={H - 6} className="vm-axis" textAnchor="middle">{axis[0]}</text>
        <text x={10} y={H / 2} className="vm-axis" textAnchor="middle" transform={`rotate(-90 10 ${H / 2})`}>{axis[1]}</text>
        {map.points.map((p) => (
          <circle key={p.chunkId} cx={s.sx(p.x)} cy={s.sy(p.y)} r={outliers.has(p.chunkId) ? 3.5 : 2.6} fill={outliers.has(p.chunkId) ? "none" : c.of(p)} stroke={outliers.has(p.chunkId) ? c.of(p) : "none"} strokeWidth={1.4} opacity={probe && !near.has(p.chunkId) && !hits.has(p.chunkId) ? 0.35 : 0.9} data-chunk={p.chunkId} />
        ))}
        {probe && [...new Set([...near.keys(), ...hits.keys()])].map((id) => {
          const p = byId.get(id);
          if (!p) return null;
          const x = s.sx(p.x);
          const y = s.sy(p.y);
          return (
            <g key={`r${id}`} className="vm-ranked">
              <line x1={s.sx(probe.x)} y1={s.sy(probe.y)} x2={x} y2={y} className="vm-link" />
              {near.has(id) && <circle cx={x} cy={y} r={6} className="vm-near" />}
              {hits.has(id) && <rect x={x - 7.5} y={y - 7.5} width={15} height={15} className="vm-hit" />}
              <text x={x + 9} y={y - 7} className="vm-rank">{[near.has(id) ? `n${near.get(id)}` : "", hits.has(id) ? `h${hits.get(id)}` : ""].filter(Boolean).join(" ")}</text>
            </g>
          );
        })}
        {probe && (
          <g className="vm-probe" aria-label={t("vm.query")}>
            <path d={`M ${s.sx(probe.x) - 7} ${s.sy(probe.y)} L ${s.sx(probe.x) + 7} ${s.sy(probe.y)} M ${s.sx(probe.x)} ${s.sy(probe.y) - 7} L ${s.sx(probe.x)} ${s.sy(probe.y) + 7}`} />
            <text x={s.sx(probe.x) + 9} y={s.sy(probe.y) + 14} className="vm-rank">{t("vm.queryLower")}</text>
          </g>
        )}
        {selected !== undefined && byId.get(selected) && <circle cx={s.sx(byId.get(selected)!.x)} cy={s.sy(byId.get(selected)!.y)} r={8} className="vm-selected" />}
      </svg>
      {hp && (
        <div className="vm-tip t3-card" style={{ left: `${(s.sx(hp.x) / W) * 100}%`, top: `${(s.sy(hp.y) / H) * 100}%` }} role="tooltip">
          <span className="t3-data kb-cite">{cite(map, hp)}</span>
          {hp.heading && <span className="t3-faint kb-heading">{hp.heading}</span>}
          <p className="vm-tip-text">{hp.preview}{hp.preview.length >= 200 ? "…" : ""}</p>
        </div>
      )}
      <ul className="vm-legend" aria-label={t("vm.legend")}>
        {c.legend.map((l) => (
          <li key={l.label}><span className="vm-swatch" style={{ background: l.color }} />{l.label} <span className="t3-faint t3-data">{l.n}</span></li>
        ))}
        {map.hints.outliers.length > 0 && <li><span className="vm-swatch vm-swatch--ring" />{t("vm.outlier")}</li>}
        {probe && <li><span className="vm-swatch vm-swatch--near" />{t("vm.nearest")} <span className="vm-swatch vm-swatch--hit" />{t("vm.hybridHit")}</li>}
      </ul>
    </div>
  );
}

/** The probe's ranks and scores as a table (the diagram's readable source). */
export function ProbeTable({ map, probe, onSelect }: { map: VectorMap; probe: VectorProbe; onSelect: (id: number) => void }) {
  const t = useT();
  const byId = new Map(map.points.map((p) => [p.chunkId, p]));
  const rows = Math.max(probe.neighbours.length, probe.hybrid.length);
  const cell = (id: number | undefined) => {
    const p = id !== undefined ? byId.get(id) : undefined;
    return p ? <button className="t3-btn t3-btn--sm t3-btn--ghost vm-cite" title={p.preview} onClick={() => onSelect(p.chunkId)}>{cite(map, p)}</button> : id !== undefined ? <span className="t3-faint">{t("vm.notOnMap", { id })}</span> : null;
  };
  return (
    <table className="t3-table vm-probe-table">
      <thead>
        <tr><th className="n">{t("vm.rank")}</th><th>{t("vm.nearMeaning")}</th><th className="n">{t("vm.cosine")}</th><th>{t("vm.hybridSearch")}</th><th className="n">{t("vm.score")}</th><th>{t("vm.foundBy")}</th></tr>
      </thead>
      <tbody>
        {Array.from({ length: rows }, (_, i) => {
          const n = probe.neighbours[i];
          const h = probe.hybrid[i];
          return (
            <tr key={i}>
              <td className="n">{i + 1}</td>
              <td>{cell(n?.chunkId)}</td>
              <td className="n t3-data">{n ? n.similarity.toFixed(3) : ""}</td>
              <td>{cell(h?.chunkId)}</td>
              <td className="n t3-data">{h ? h.score.toFixed(4) : ""}</td>
              <td>{h ? <span className="t3-tag">{h.match === "both" ? t("kb.both") : h.match === "vector" ? t("kb.meaning") : t("kb.keywordTag")}</span> : ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Quality hints: near-duplicates, outliers, documents without vectors. */
export function MapHints({ map, onSelect }: { map: VectorMap; onSelect: (id: number) => void }) {
  const t = useT();
  const byId = new Map(map.points.map((p) => [p.chunkId, p]));
  const h = map.hints;
  const link = (id: number) => (byId.get(id) ? <button key={id} className="t3-btn t3-btn--sm t3-btn--ghost vm-cite" title={byId.get(id)!.preview} onClick={() => onSelect(id)}>{cite(map, byId.get(id)!)}</button> : <span key={id}>{t("vm.chunkN", { id })}</span>);
  return (
    <div className="vm-hints">
      <div>
        <span className="t3-label">{t("vm.nearDup")}</span>
        {h.duplicates.length ? (
          <ul>{h.duplicates.slice(0, 20).map((d) => <li key={`${d.a}-${d.b}`}>{link(d.a)} {t("seq.and")} {link(d.b)} <span className="t3-faint t3-data">cosine {d.similarity.toFixed(3)}</span></li>)}</ul>
        ) : <p className="t3-faint hint">{t("vm.noDup")}</p>}
        {h.duplicates.length > 20 && <p className="t3-faint hint">{t("vm.morePairs", { n: h.duplicates.length - 20 })}</p>}
      </div>
      <div>
        <span className="t3-label">{t("vm.outliers")}</span>
        {h.outliers.length ? <ul>{h.outliers.slice(0, 20).map((id) => <li key={id}>{link(id)}</li>)}</ul> : <p className="t3-faint hint">{t("vm.noOutliers")}</p>}
      </div>
      <div>
        <span className="t3-label">{t("vm.noVectors")}</span>
        {h.noVectors.length ? <ul>{h.noVectors.map((d) => <li key={d.documentId}>{d.path.split("/").pop()} <span className="t3-faint t3-data">{d.vectors}/{d.chunks}</span></li>)}</ul> : <p className="t3-faint hint">{t("vm.allVectors")}</p>}
      </div>
    </div>
  );
}

/** Screen "Knowledge – chunks and vectors" (8.4): the vector map, quality hints and the query probe. */
export function VectorMapSection({ kb, onShowChunks }: { kb: KnowledgeBase; onShowChunks: (documentId: string) => void }) {
  const t = useT();
  const core = useCore();
  const { openDrawing } = useAppState();
  const [method, setMethod] = useState<VectorMapMethod>("pca");
  const [colorBy, setColorBy] = useState<ColorBy>("document");
  const [map, setMap] = useState<VectorMap>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [hover, setHover] = useState<number>();
  const [selected, setSelected] = useState<number>();
  const [chunk, setChunk] = useState<KnowledgeChunk>();
  const [query, setQuery] = useState("");
  const [probe, setProbe] = useState<VectorProbe>();
  const vectors = kb.documents.reduce((n, d) => n + d.embedded, 0);

  const load = async (m: VectorMapMethod) => {
    setBusy(true);
    setError(undefined);
    setProbe(undefined);
    try {
      setMap(await core.call("knowledge.vectorMap", { kbId: kb.id, method: m }));
      setMethod(m);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const runProbe = async () => {
    if (!query.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      setProbe(await core.call("knowledge.probe", { kbId: kb.id, query: query.trim(), method, k: 10 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  useEffect(() => {
    const p = selected !== undefined ? map?.points.find((x) => x.chunkId === selected) : undefined;
    if (!p) return setChunk(undefined);
    core.call("knowledge.chunks", { kbId: kb.id, documentId: p.documentId, chunkId: p.chunkId, offset: 0, limit: 1 }).then((r) => setChunk(r.chunks[0]), () => setChunk(undefined));
  }, [core, kb.id, map, selected]);
  const sp = selected !== undefined ? map?.points.find((x) => x.chunkId === selected) : undefined;
  const spDoc = sp ? kb.documents.find((d) => d.id === sp.documentId) : undefined;

  return (
    <>
      <h2 className="t3-title section">{t("vm.title")}</h2>
      <Lead text={t("vm.lead2")} />
      {kb.embedding && kb.embedding.where !== "this-pc" && <p className="t3-muted hint">{t("vm.probeSent", { to: kb.embedding.label })}</p>}
      <div className="kb-chunk-filters">
        <Segmented label={t("vm.projection")}>
          <button type="button" aria-pressed={map?.method === "pca" || (!map && method === "pca")} disabled={busy} onClick={() => void load("pca")}>PCA</button>
          <button type="button" aria-pressed={map?.method === "umap"} disabled={busy} onClick={() => void load("umap")} title={t("vm.umapTitle")}>UMAP</button>
        </Segmented>
        <select className="t3-select" aria-label={t("vm.colourBy")} value={colorBy} onChange={(e) => setColorBy(e.target.value as ColorBy)}>
          <option value="document">{t("vm.byDoc")}</option>
          <option value="type">{t("vm.byType")}</option>
          <option value="cluster">{t("vm.byCluster")}</option>
        </select>
        {!map && <button className="t3-btn" disabled={busy || vectors < 2} onClick={() => void load(method)}>{busy ? t("vm.drawing") : t("vm.showMap")}</button>}
        {map && <span className="t3-faint hint t3-data">{t("vm.meta", { points: map.points.length, clusters: map.clusters, model: map.model })}{map.sampled ? `, ${t("vm.sample", { n: map.sampled.total })}` : ""}{map.engine === "core" ? `, ${t("vm.pcaApp")}` : ""}{map.cached ? `, ${t("vm.cached")}` : `, ${formatDuration(map.ms)}`}</span>}
        {map?.hintsSkipped && <span className="t3-faint hint">{t("vm.hintsSkipped")}</span>}
      </div>
      {vectors < 2 && <p className="t3-faint hint">{t("vm.needTwo")}</p>}
      {error && <p className="hint err">{error}</p>}
      {map && (
        <>
          <form className="kb-search vm-probe-form" onSubmit={(e) => (e.preventDefault(), void runProbe())}>
            <input className="t3-input" type="search" placeholder={t("vm.probePh")} aria-label={t("vm.probeAria")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <button className="t3-btn" type="submit" disabled={!query.trim() || busy}>{busy ? t("vm.probing") : t("vm.probe")}</button>
            {probe && <button type="button" className="t3-btn t3-btn--ghost" onClick={() => setProbe(undefined)}>{t("dwg.clear")}</button>}
          </form>
          {probe?.note && <p className="hint warn">{probe.note}</p>}
          <div className="vm-layout">
            <MapPlot map={map} colorBy={colorBy} probe={probe} hover={hover} selected={selected} onHover={setHover} onSelect={setSelected} />
            {sp && (
              <aside className="vm-chunk t3-card" aria-label={t("vm.chunk")}>
                <div className="kb-hit-head">
                  <span className="t3-data kb-cite">{cite(map, sp)}</span>
                  <span className="grow" />
                  <button className="t3-icon-btn" title={t("common.close")} onClick={() => setSelected(undefined)}><i className="codicon codicon-close" aria-hidden="true" /></button>
                </div>
                {sp.heading && <p className="t3-muted kb-heading">{sp.heading}</p>}
                <pre className="t3-data kb-chunk">{chunk?.text ?? sp.preview}</pre>
                <div className="perm-actions">
                  <button className="t3-btn t3-btn--sm" onClick={() => onShowChunks(sp.documentId)}>{t("vm.showInTable")}</button>
                  {spDoc?.kind === "pdf" && sp.page && <button className="t3-btn t3-btn--sm ref-btn" onClick={() => openDrawing({ path: spDoc.path, page: sp.page!, label: cite(map, sp) })}><i className="codicon codicon-go-to-file" aria-hidden="true" />{t("kb.openPageN", { n: sp.page })}</button>}
                </div>
              </aside>
            )}
          </div>
          {probe && <ProbeTable map={map} probe={probe} onSelect={setSelected} />}
          <MapHints map={map} onSelect={setSelected} />
        </>
      )}
    </>
  );
}
