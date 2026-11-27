"""DXF drawings as knowledge (docs/architecture.md 8.1, v1 formats). Needs the "formats" extra (ezdxf, MIT).

Reads layers, block definitions, block references with their attributes (title blocks!),
text and multiline text with positions, and dimensions, per layout (model space and each
paper space layout), and writes a short summary per layout. Geometry is not read: the
knowledge base and the agent tools need words and numbers, not lines.

DWG is not read: it is a closed format. Export DXF from AutoCAD (or use the AutoCAD plug-in).
"""

from __future__ import annotations

import os
import re
import time
from collections import Counter
from typing import Any, Callable

#: Texts kept per layout; larger drawings say "truncated".
MAX_TEXTS = 20_000
MAX_INSERTS = 20_000
TITLE_RE = re.compile(r"title|tblock|tb[-_ ]|^tb$|border|frame|sheet|khung|ten[-_ ]?ban[-_ ]?ve", re.I)

Progress = Callable[[dict[str, Any]], None]


class NotDxfError(ValueError):
    pass


def _round(v: float) -> float:
    return round(float(v), 2)


def _xy(p: Any) -> list[float]:
    try:
        return [_round(p[0]), _round(p[1])]
    except Exception:
        return [0.0, 0.0]


def _clean(s: str) -> str:
    return re.sub(r"[ \t]+", " ", s.replace("\r", "")).strip()


def check_not_dwg(path: str) -> None:
    with open(path, "rb") as f:
        head = f.read(6)
    if head.startswith(b"AC10") or head.startswith(b"AC1."):
        raise NotDxfError("This is a DWG file. DWG is not supported: export it as DXF from AutoCAD (or use the AutoCAD plug-in), then add the DXF.")


def _text_of(e: Any) -> str:
    t = e.dxftype()
    if t == "MTEXT":
        return _clean(e.plain_text())
    if t in ("TEXT", "ATTRIB", "ATTDEF"):
        return _clean(e.plain_text() if hasattr(e, "plain_text") else e.dxf.text)
    return ""


def _dimension(e: Any) -> dict[str, Any]:
    try:
        m = e.get_measurement()
        value = _round(m) if isinstance(m, (int, float)) else _round(abs(m))
    except Exception:
        value = None
    override = _clean(e.dxf.get("text", "") or "")
    text = override.replace("<>", "" if value is None else f"{value:g}") if override else ("" if value is None else f"{value:g}")
    return {"text": text, "value": value, "layer": e.dxf.layer, "at": _xy(e.dxf.get("text_midpoint", e.dxf.get("defpoint", (0, 0))))}


def _layout_info(layout: Any) -> dict[str, Any]:
    info: dict[str, Any] = {"name": layout.name, "kind": "model" if layout.is_modelspace else "paper"}
    if not layout.is_modelspace:
        try:
            w, h = layout.dxf.get("paper_width", 0), layout.dxf.get("paper_height", 0)
            if w and h:
                info["paper"] = f"{round(w)} x {round(h)} mm"
        except Exception:
            pass
    return info


def dxf_extract(path: str, progress: Progress | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    check_not_dwg(path)
    import ezdxf
    from ezdxf import recover
    from ezdxf import units as dxf_units

    try:
        doc, auditor = recover.readfile(path)
    except (OSError, ezdxf.DXFStructureError) as err:
        raise NotDxfError(f"Not a readable DXF file: {err}") from err
    errors = len(auditor.errors)

    layers = []
    for layer in doc.layers:
        layers.append({
            "name": layer.dxf.name,
            "color": int(layer.dxf.get("color", 7)),
            "linetype": layer.dxf.get("linetype", "Continuous"),
            "on": bool(layer.is_on()),
            "frozen": bool(layer.is_frozen()),
            "locked": bool(layer.is_locked()),
            "entities": 0,
        })
    layer_count: Counter[str] = Counter()

    blocks = []
    for block in doc.blocks:
        if block.is_any_layout or block.name.startswith("*"):
            continue
        attdefs = [{"tag": a.dxf.tag, "prompt": _clean(a.dxf.get("prompt", "") or ""), "default": _text_of(a)} for a in block.query("ATTDEF")]
        blocks.append({"name": block.name, "attdefs": attdefs, "count": 0})
    block_count: Counter[str] = Counter()

    layouts_out = []
    names = doc.layouts.names_in_taborder()
    for li, name in enumerate(names):
        layout = doc.layouts.get(name)
        if progress:
            progress({"stage": f"layout {name}", "done": li, "total": len(names)})
        info = _layout_info(layout)
        types: Counter[str] = Counter()
        texts: list[dict[str, Any]] = []
        dims: list[dict[str, Any]] = []
        inserts: list[dict[str, Any]] = []
        truncated = False
        for e in layout:
            t = e.dxftype()
            types[t] += 1
            lay = e.dxf.get("layer", "0")
            layer_count[lay] += 1
            if t in ("TEXT", "MTEXT"):
                s = _text_of(e)
                if s:
                    if len(texts) < MAX_TEXTS:
                        texts.append({"text": s, "layer": lay, "at": _xy(e.dxf.insert), "kind": t, "height": _round(e.dxf.get("height" if t == "TEXT" else "char_height", 0) or 0)})
                    else:
                        truncated = True
            elif t == "DIMENSION":
                if len(dims) < MAX_TEXTS:
                    dims.append(_dimension(e))
                else:
                    truncated = True
            elif t == "INSERT":
                block_count[e.dxf.name] += 1
                if len(inserts) >= MAX_INSERTS:
                    truncated = True
                    continue
                attribs = {}
                for a in e.attribs:
                    v = _text_of(a)
                    if v:
                        attribs[a.dxf.tag] = v
                if attribs:
                    inserts.append({"block": e.dxf.name, "layer": lay, "at": _xy(e.dxf.insert), "attribs": attribs})
        title = [i for i in inserts if len(i["attribs"]) >= 2 and (TITLE_RE.search(i["block"]) or TITLE_RE.search(i["layer"]) or (info["kind"] == "paper" and len(i["attribs"]) >= 4))]
        layers_used = sorted({x["layer"] for x in texts} | {x["layer"] for x in dims} | {x["layer"] for x in inserts})
        info.update({
            "entities": sum(types.values()),
            "types": dict(types.most_common()),
            "texts": texts,
            "dimensions": dims,
            "inserts": inserts,
            "titleBlocks": title,
            "layers": layers_used,
            "truncated": truncated,
        })
        info["summary"] = summarize(info)
        layouts_out.append(info)

    for layer in layers:
        layer["entities"] = layer_count.get(layer["name"], 0)
    for b in blocks:
        b["count"] = block_count.get(b["name"], 0)
    try:
        unit = dxf_units.unit_name(doc.units)
    except Exception:
        unit = "unitless"
    return {
        "format": "dxf",
        "version": doc.dxfversion,
        "release": doc.acad_release,
        "units": unit,
        "size": os.path.getsize(path),
        "layers": layers,
        "blocks": blocks,
        "layouts": layouts_out,
        "repaired": errors,
        "ms": int((time.perf_counter() - t0) * 1000),
    }


def summarize(layout: dict[str, Any]) -> str:
    """One paragraph per layout: what is on it, for the knowledge base and dxf.inspect."""
    parts = [f"{'Model space' if layout['kind'] == 'model' else 'Layout ' + layout['name']}{', paper ' + layout['paper'] if layout.get('paper') else ''}: {layout['entities']} entities"]
    top = ", ".join(f"{n} {t}" for t, n in list(layout["types"].items())[:6])
    if top:
        parts.append(top)
    parts.append(f"{len(layout['texts'])} texts, {len(layout['dimensions'])} dimensions, {len(layout['inserts'])} blocks with attributes on {len(layout['layers'])} layers")
    for tb in layout["titleBlocks"][:2]:
        parts.append(f"title block {tb['block']}: " + "; ".join(f"{k}={v}" for k, v in list(tb["attribs"].items())[:12]))
    if layout["truncated"]:
        parts.append("(large drawing: lists were cut)")
    return ". ".join(parts) + "."
