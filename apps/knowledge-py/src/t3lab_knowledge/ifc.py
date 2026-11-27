"""IFC models as knowledge (docs/architecture.md 8.1, v1 formats). Needs the "formats" extra.

ifcopenshell (LGPL-3.0-or-later) runs only in this separate worker process, installed by the
user; the app does not link it. We read the text of the model, not its geometry: project, site,
building and storeys, element counts by IFC class, each element's GlobalId, name, type, storey,
property sets and quantities, and the spatial tree. This is not a viewer.

The whole file is loaded in memory by ifcopenshell (about 10 times its size), so the Core
refuses files above its limit, and at most MAX_ELEMENTS elements get their properties read.
"""

from __future__ import annotations

import os
import time
from collections import Counter
from typing import Any, Callable

MAX_ELEMENTS = 50_000
MAX_PROPS = 60
Progress = Callable[[dict[str, Any]], None]


def _val(v: Any) -> Any:
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return round(v, 6)
    if isinstance(v, (list, tuple)):
        return [_val(x) for x in v[:20]]
    if hasattr(v, "is_a"):
        return getattr(v, "Name", None) or f"#{v.id()} {v.is_a()}"
    return str(v)


def _psets(get_psets: Callable[..., dict], el: Any, **kw: Any) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    try:
        raw = get_psets(el, **kw)
    except Exception:
        return out
    for name, props in raw.items():
        if not isinstance(props, dict):
            continue
        clean = {k: _val(v) for k, v in list(props.items())[:MAX_PROPS] if k != "id" and v not in (None, "")}
        if clean:
            out[name] = clean
    return out


def ifc_extract(path: str, progress: Progress | None = None, max_elements: int = MAX_ELEMENTS) -> dict[str, Any]:
    t0 = time.perf_counter()
    import ifcopenshell
    import ifcopenshell.util.element as util

    if progress:
        progress({"stage": "opening the model", "done": 0, "total": 1})
    try:
        f = ifcopenshell.open(path)
    except Exception as err:
        raise ValueError(f"Not a readable IFC file: {err}") from err

    def node(e: Any) -> dict[str, Any]:
        d: dict[str, Any] = {"id": e.GlobalId, "cls": e.is_a(), "name": e.Name or ""}
        if e.is_a("IfcBuildingStorey") and getattr(e, "Elevation", None) is not None:
            d["elevation"] = round(float(e.Elevation), 3)
        return d

    projects = f.by_type("IfcProject")
    project = projects[0] if projects else None

    # Spatial tree: project > site > building > storey > space, with element counts per node.
    contained: dict[int, list[Any]] = {}
    for rel in f.by_type("IfcRelContainedInSpatialStructure"):
        contained.setdefault(rel.RelatingStructure.id(), []).extend(rel.RelatedElements)

    def tree(e: Any, depth: int = 0) -> dict[str, Any]:
        n = node(e)
        kids = []
        if depth < 8:
            for rel in getattr(e, "IsDecomposedBy", None) or []:
                for c in rel.RelatedObjects:
                    if c.is_a("IfcSpatialElement") or c.is_a("IfcSpatialStructureElement"):
                        kids.append(tree(c, depth + 1))
        if kids:
            n["children"] = kids
        els = contained.get(e.id(), [])
        if els:
            n["elements"] = len(els)
            n["classes"] = dict(Counter(x.is_a() for x in els).most_common())
        return n

    spatial = tree(project) if project else None

    elements = [e for e in f.by_type("IfcElement")] + [e for e in f.by_type("IfcSpace")]
    counts = Counter(e.is_a() for e in elements)
    storeys = [node(s) for s in f.by_type("IfcBuildingStorey")]
    storeys.sort(key=lambda s: s.get("elevation", 0))

    def storey_of(el: Any) -> str | None:
        # Contained in a storey or a space, or (spaces) part of a storey.
        c = util.get_container(el) or util.get_aggregate(el)
        for _ in range(6):
            if c is None:
                return None
            if c.is_a("IfcBuildingStorey"):
                return c.Name or c.GlobalId
            c = util.get_aggregate(c) or util.get_container(c)
        return None

    out_elements = []
    total = min(len(elements), max_elements)
    for i, el in enumerate(elements[:max_elements]):
        if progress and i % 250 == 0:
            progress({"stage": "reading properties", "done": i, "total": total})
        t = util.get_type(el)
        d: dict[str, Any] = {"id": el.GlobalId, "cls": el.is_a(), "name": el.Name or ""}
        if t is not None:
            d["type"] = t.Name or t.is_a()
        s = storey_of(el)
        if s:
            d["storey"] = s
        tag = getattr(el, "Tag", None)
        if tag:
            d["tag"] = str(tag)
        ps = _psets(util.get_psets, el, psets_only=True)
        if ps:
            d["psets"] = ps
        qs = _psets(util.get_psets, el, qtos_only=True)
        if qs:
            d["qtos"] = qs
        out_elements.append(d)
    if progress:
        progress({"stage": "done", "done": total, "total": total})

    def named(cls: str) -> list[dict[str, Any]]:
        return [node(x) for x in f.by_type(cls)]

    return {
        "format": "ifc",
        "schema": f.schema,
        "size": os.path.getsize(path),
        "project": {**node(project), "longName": getattr(project, "LongName", None) or ""} if project else None,
        "sites": named("IfcSite"),
        "buildings": named("IfcBuilding"),
        "storeys": storeys,
        "counts": dict(counts.most_common()),
        "spatial": spatial,
        "elements": out_elements,
        "truncated": len(elements) > max_elements,
        "total": len(elements),
        "ms": int((time.perf_counter() - t0) * 1000),
    }
