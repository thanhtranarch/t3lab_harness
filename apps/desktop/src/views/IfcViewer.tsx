import wasmUrl from "web-ifc/web-ifc.wasm?url";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { flattenTree, openIfc, pathTo, type IfcModel, type IfcProperty, type IfcTreeNode } from "../models/ifcModel";
import { IfcScene } from "../models/ifcScene";
import type { ModelFocus } from "./ModelsView";
import { useT } from "../i18n";

/** `frame` places the two parts in the view shell: the model tree (side list) and the 3D canvas (body). */
type Props = { projectId: string; path: string; frame: (tree: ReactNode, main: ReactNode) => ReactNode; focus?: ModelFocus };
type Selected = { expressID: number; name: string; type: string; guid?: string; props: IfcProperty[] };

/** The local IFC viewer: spatial tree, 3D view and the properties of the selected element. */
export function IfcViewer({ projectId, path, frame, focus }: Props) {
  const t = useT();
  const core = useCore();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<IfcScene>();
  const [model, setModel] = useState<IfcModel>();
  const [state, setState] = useState<{ text: string; error?: boolean }>({ text: t("models.readingIfc") });
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Selected>();
  const [filter, setFilter] = useState("");
  const [missing, setMissing] = useState<string[]>([]);

  // Load: fetch from the Core (UI token), parse with web-ifc (bundled WebAssembly), build the scene.
  useEffect(() => {
    let live = true;
    let m: IfcModel | undefined;
    (async () => {
      const url = core.modelUrl(projectId, path);
      if (!url) throw new Error(t("models.ifcInDesktop"));
      const res = await fetch(url, { headers: core.authHeaders() });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!live) return;
      setState({ text: t("models.building") });
      m = await openIfc(bytes, { wasmUrl });
      if (!live) return m.close();
      setModel(m);
      setOpen(new Set(flattenTree(m.tree).filter((x) => x.depth < 4).map((x) => x.node.expressID)));
      setState({ text: "" });
    })().catch((err: unknown) => live && setState({ text: t("dwg.couldNotOpen", { path, error: err instanceof Error ? err.message : String(err) }), error: true }));
    return () => {
      live = false;
      scene.current?.dispose();
      scene.current = undefined;
      m?.close();
    };
  }, [core, projectId, path]);

  const pickElement = async (expressID: number | undefined, fly = false, point?: [number, number, number]) => {
    if (!model || expressID === undefined) {
      setSelected(undefined);
      scene.current?.select([]);
      return;
    }
    scene.current?.select([expressID], { fly, ...(point ? { point } : {}) });
    const p = await model.properties(expressID);
    setSelected({ expressID, ...p });
    const route = pathTo(model.tree, expressID);
    if (route) setOpen((o) => new Set([...o, ...route]));
  };

  useEffect(() => {
    if (!model || !host.current) return;
    try {
      scene.current = new IfcScene(host.current, model, (id) => void pickElement(id));
    } catch (err) {
      setState({ text: t("models.no3d", { error: err instanceof Error ? err.message : String(err) }), error: true });
    }
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [model]);

  // "Show in model" from a clash or an issue: select by GlobalId and fly there.
  useEffect(() => {
    if (!model || !focus) return;
    const ids = focus.guids.map((g) => [g, model.expressIdOf(g)] as const);
    setMissing(ids.filter(([, id]) => id === undefined).map(([g]) => g));
    const found = ids.flatMap(([, id]) => (id === undefined ? [] : [id]));
    scene.current?.select(found, { fly: true, ...(focus.point ? { point: focus.point } : {}) });
    if (found[0] !== undefined) void model.properties(found[0]).then((p) => setSelected({ expressID: found[0]!, ...p }));
    setOpen((o) => new Set([...o, ...found.flatMap((id) => pathTo(model.tree, id) ?? [])]));
  }, [model, focus]);

  const rows = useMemo(() => {
    if (!model) return [];
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const all = flattenTree(model.tree);
    if (words.length) return all.filter(({ node }) => words.every((w) => `${node.name} ${node.type} ${node.guid ?? ""}`.toLowerCase().includes(w)));
    // Only nodes whose parents are all open.
    const out: { node: IfcTreeNode; depth: number }[] = [];
    const walk = (n: IfcTreeNode, d: number) => {
      out.push({ node: n, depth: d });
      if (open.has(n.expressID)) n.children.forEach((c) => walk(c, d + 1));
    };
    walk(model.tree, 0);
    return out;
  }, [model, open, filter]);

  const sets = useMemo(() => {
    const m = new Map<string, IfcProperty[]>();
    for (const p of selected?.props ?? []) m.set(p.set, [...(m.get(p.set) ?? []), p]);
    return [...m];
  }, [selected]);

  return frame(
      <>
        <div className="side-head"><span className="t3-label">{t("models.tree")}{model ? ` (${model.schema})` : ""}</span></div>
        <div className="side-body mdl-tree" role="tree" aria-label={t("models.ifcTree")}>
          {model && <input className="t3-input dwg-filter" type="search" placeholder={t("models.treeFilterPh")} aria-label={t("models.treeFilter")} value={filter} onChange={(e) => setFilter(e.target.value)} />}
          {rows.map(({ node, depth }) => (
            <div key={node.expressID} role="treeitem" aria-selected={selected?.expressID === node.expressID} aria-expanded={node.children.length ? open.has(node.expressID) : undefined} className="tree-row" style={{ paddingLeft: 6 + depth * 14 }}>
              {node.children.length > 0 && !filter ? (
                <button className="tree-twist" aria-label={open.has(node.expressID) ? t("models.fold") : t("models.unfold")} onClick={() => setOpen((o) => {
                  const n = new Set(o);
                  if (n.has(node.expressID)) n.delete(node.expressID);
                  else n.add(node.expressID);
                  return n;
                })}>
                  <i className={`codicon codicon-chevron-${open.has(node.expressID) ? "down" : "right"}`} aria-hidden="true" />
                </button>
              ) : <span className="tree-twist" />}
              <button className="tree-label" onClick={() => void pickElement(node.expressID, true)} title={node.guid}>
                <span className="t3-data t3-faint tree-type">{node.type.replace(/^Ifc/, "")}</span> {node.name}
              </button>
            </div>
          ))}
        </div>
      </>,
      <section className="mdl-main" aria-label={t("models.modelOf", { path })}>
        <div ref={host} className="mdl-canvas" />
        {state.text && <div className={`viewer-msg ${state.error ? "hint err" : "t3-muted"}`}>{state.text}</div>}
        {model && (
          <div className="t3-float mdl-bar">
            <span className="t3-data">{path.split("/").pop()}</span>
            <span className="t3-faint t3-data">{t("run.elements", { count: model.elementCount })}</span>
            <button className="t3-icon-btn" title={t("models.fitModel")} onClick={() => scene.current?.home()}><i className="codicon codicon-screen-full" aria-hidden="true" /></button>
          </div>
        )}
        {focus && missing.length > 0 && model && (
          <div className="t3-float mdl-error" role="status">{t("models.missing", { label: focus.label, n: missing.length, total: focus.guids.length, ids: missing.join(", ") })}</div>
        )}
        {selected && (
          <section className="t3-float props-card mdl-props" aria-label={t("models.elProps")}>
            <h2 className="t3-title">{selected.name}</h2>
            <dl className="props">
              <dt className="t3-label">{t("models.class")}</dt><dd className="t3-data">{selected.type}</dd>
              <dt className="t3-label">GlobalId</dt><dd className="t3-data">{selected.guid ?? "-"}</dd>
            </dl>
            <div className="mdl-psets">
              {sets.filter(([s]) => s !== "Attributes").map(([s, list]) => (
                <div key={s}>
                  <span className="t3-label">{s}</span>
                  <dl className="props">
                    {list.map((p, i) => <Fragment key={i}><dt className="t3-label">{p.name}</dt><dd className="t3-data">{p.value || "-"}</dd></Fragment>)}
                  </dl>
                </div>
              ))}
            </div>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void pickElement(undefined)}>{t("models.clearSel")}</button>
          </section>
        )}
      </section>,
  );
}
