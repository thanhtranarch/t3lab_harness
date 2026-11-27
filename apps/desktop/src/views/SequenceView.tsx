/**
 * Sequence diagram (screen 8): buildSequence (packages/protocol) drawn as SVG, with the filters
 * "hide model calls" and "hide tool detail", and the Mermaid export (copy, save as .mmd).
 * Click an arrow to see its event.
 */
import { toMermaid, type SeqItem, type SequenceModel } from "@t3lab/protocol";
import { useMemo, useState } from "react";
import { useT } from "../i18n";

export const SEQ = { colW: 168, headH: 34, rowH: 30, noteH: 26, parHead: 22, pad: 16 } as const;

interface Row {
  y: number;
  item: SeqItem;
}

interface ParBox {
  y0: number;
  y1: number;
  label: string;
  dividers: { y: number; label: string }[];
  depth: number;
}

/** Rows of the diagram: one per arrow or note, par blocks as frames around their branches. */
export function layoutSequence(m: SequenceModel): { rows: Row[]; pars: ParBox[]; height: number; width: number; col: Map<string, number> } {
  const col = new Map(m.participants.map((p, i) => [p.id, i]));
  const rows: Row[] = [];
  const pars: ParBox[] = [];
  let y = SEQ.pad + SEQ.headH + 16;
  const walk = (items: SeqItem[], depth: number) => {
    for (const it of items) {
      if (it.kind === "par") {
        const box: ParBox = { y0: y, y1: y, label: it.label, dividers: [], depth };
        y += SEQ.parHead;
        it.branches.forEach((b, i) => {
          if (i > 0) {
            box.dividers.push({ y, label: b.label });
            y += SEQ.parHead;
          } else box.label = `par  ${b.label}`;
          walk(b.items, depth + 1);
          if (!b.items.length) y += SEQ.rowH;
        });
        box.y1 = y + 4;
        y += 12;
        pars.push(box);
      } else {
        rows.push({ y, item: it });
        y += it.kind === "note" ? SEQ.noteH + 8 : SEQ.rowH;
      }
    }
  };
  walk(m.items, 0);
  return { rows, pars, height: y + SEQ.pad, width: SEQ.pad * 2 + Math.max(1, m.participants.length) * SEQ.colW, col };
}

const cx = (i: number) => SEQ.pad + i * SEQ.colW + SEQ.colW / 2;

export function SequenceSvg({ model, onSelect, selected, animateFrom }: { model: SequenceModel; onSelect?: (eventId: string) => void; selected?: string; animateFrom?: number }) {
  const t = useT();
  const lay = useMemo(() => layoutSequence(model), [model]);
  return (
    <svg className="seq-svg" width={lay.width} height={lay.height} viewBox={`0 0 ${lay.width} ${lay.height}`} role="img" aria-label={t("seq.aria", { parts: model.participants.length, msgs: model.count })}>
      <defs>
        <marker id="s-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--t3-text-2)" />
        </marker>
      </defs>
      {model.participants.map((p, i) => (
        <g key={p.id} className={`seq-part seq-part--${p.kind}`}>
          <line x1={cx(i)} x2={cx(i)} y1={SEQ.pad + SEQ.headH} y2={lay.height - SEQ.pad} className="seq-life" />
          <rect x={cx(i) - SEQ.colW / 2 + 8} y={SEQ.pad} width={SEQ.colW - 16} height={SEQ.headH} rx={4} />
          <text x={cx(i)} y={SEQ.pad + 21} textAnchor="middle" className="seq-part-label">{p.label.length > 22 ? `${p.label.slice(0, 21)}…` : p.label}</text>
        </g>
      ))}
      {lay.pars.map((b, i) => {
        const x0 = SEQ.pad + 4 + b.depth * 6;
        const x1 = lay.width - SEQ.pad - 4 - b.depth * 6;
        return (
          <g key={i} className="seq-par">
            <rect x={x0} y={b.y0} width={x1 - x0} height={b.y1 - b.y0} />
            <text x={x0 + 8} y={b.y0 + 15} className="seq-par-label">{b.label}</text>
            {b.dividers.map((d, k) => (
              <g key={k}>
                <line x1={x0} x2={x1} y1={d.y} y2={d.y} className="seq-par-div" />
                <text x={x0 + 8} y={d.y + 15} className="seq-par-label">{t("seq.and")}  {d.label}</text>
              </g>
            ))}
          </g>
        );
      })}
      {lay.rows.map(({ y, item }, n) => {
        if (item.kind === "par") return null;
        const fresh = animateFrom !== undefined && item.index >= animateFrom;
        const cls = `${selected === item.eventId ? " seq-sel" : ""}${fresh ? " seq-new" : ""}`;
        const pick = () => onSelect?.(item.eventId);
        if (item.kind === "note") {
          const cols = item.over.map((o) => lay.col.get(o) ?? 0);
          const a = Math.min(...cols);
          const b = Math.max(...cols);
          const x = cx(a) - (a === b ? 70 : 20);
          const w = cx(b) - cx(a) + (a === b ? 140 : 40);
          return (
            <g key={n} className={`seq-note${cls}`} onClick={pick} role="button" tabIndex={0} onKeyDown={(k) => k.key === "Enter" && pick()}>
              <title>{item.full}</title>
              <rect x={x} y={y} width={w} height={SEQ.noteH} rx={2} />
              <text x={x + w / 2} y={y + 17} textAnchor="middle">{item.text}</text>
            </g>
          );
        }
        const a = lay.col.get(item.from) ?? 0;
        const b = lay.col.get(item.to) ?? 0;
        const ay = y + 18;
        if (a === b) {
          const x = cx(a);
          return (
            <g key={n} className={`seq-msg${item.dashed ? " seq-msg--back" : ""}${cls}`} onClick={pick} role="button" tabIndex={0} onKeyDown={(k) => k.key === "Enter" && pick()}>
              <title>{item.full}</title>
              <path d={`M${x},${ay - 6} h30 v12 h-30`} markerEnd="url(#s-arrow)" />
              <text x={x + 36} y={ay} className="seq-msg-text">{item.text}</text>
            </g>
          );
        }
        const x1 = cx(a);
        const x2 = cx(b);
        return (
          <g key={n} className={`seq-msg${item.dashed ? " seq-msg--back" : ""}${cls}`} onClick={pick} role="button" tabIndex={0} onKeyDown={(k) => k.key === "Enter" && pick()}>
            <title>{item.full}</title>
            <line x1={x1} x2={x2 + (x2 > x1 ? -2 : 2)} y1={ay} y2={ay} markerEnd="url(#s-arrow)" />
            <line x1={x1} x2={x2} y1={ay} y2={ay} className="seq-hit" />
            <text x={(x1 + x2) / 2} y={ay - 6} textAnchor="middle" className="seq-msg-text">{item.text}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Copy and save the Mermaid text. */
export function MermaidExport({ model, name }: { model: SequenceModel; name: string }) {
  const t = useT();
  const [note, setNote] = useState<string>();
  const text = useMemo(() => toMermaid(model), [model]);
  const [show, setShow] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(text).then(
      () => setNote(t("seq.copied")),
      () => setNote(t("seq.noClipboard")),
    );
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/vnd.mermaid;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.replace(/[^\w.-]+/g, "-").slice(0, 60) || "sequence"}.mmd`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote(t("seq.saved", { file: a.download }));
  };
  return (
    <div className="mermaid-export">
      <button className="t3-btn t3-btn--sm" onClick={copy}>{t("seq.copyMermaid")}</button>
      <button className="t3-btn t3-btn--sm" onClick={save}>{t("seq.saveMmd")}</button>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={show} onClick={() => setShow((x) => !x)}>{show ? t("seq.hideText") : t("seq.showText")}</button>
      {note && <span className="t3-faint hint" role="status">{note}</span>}
      {show && <pre className="t3-data mermaid-text" aria-label={t("seq.mermaidText")}>{text}</pre>}
    </div>
  );
}
