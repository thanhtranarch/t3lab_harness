"""IDS 1.0 (buildingSMART Information Delivery Specification): read an .ids file and check an IFC file with it.

This is T3Lab's own reader and checker, written from the published IDS 1.0 documentation. It does not
use ifctester and ships no buildingSMART files (the IDS schema and examples are CC BY-ND 4.0;
our code and test files are our own). It reads the XML with the standard library and the IFC with
ifcopenshell (LGPL-3.0-or-later, used in this separate process, as for ifc_extract).

Facets: entity, attribute, property (property sets and quantity sets, with dataType), classification,
material and partOf (aggregates, spatial containment, nesting). Values: simpleValue and xs:restriction
with enumeration, pattern, bounds and lengths. What this checker does not support is reported per
specification ("unsupported"), never counted as a pass.

    ids_read(path)            -> {"title", "specifications": [{"name", "applicability", "requirements", ...}], "sha256"}
    ids_check(ids_path, ifc)  -> {"specifications": [{"name", "status", "applicable", "passed", "failed": [...]}], ...}
"""

from __future__ import annotations

import hashlib
import math
import os
import re
import xml.etree.ElementTree as ET
from typing import Any, Callable

Progress = Callable[[dict[str, Any]], None]

#: An .ids file larger than this is not read.
MAX_IDS_BYTES = 10 * 1024 * 1024
#: Failed elements kept per specification (the count is always full).
MAX_FAILURES = 200

FACETS = ("entity", "attribute", "property", "classification", "material", "partOf")
BOUNDS = ("minInclusive", "maxInclusive", "minExclusive", "maxExclusive")
LENGTHS = ("length", "minLength", "maxLength")
#: Quantity entity → the IFC measure type an IDS dataType names.
QUANTITY_TYPES = {
    "IfcQuantityLength": "IFCLENGTHMEASURE",
    "IfcQuantityArea": "IFCAREAMEASURE",
    "IfcQuantityVolume": "IFCVOLUMEMEASURE",
    "IfcQuantityCount": "IFCCOUNTMEASURE",
    "IfcQuantityWeight": "IFCMASSMEASURE",
    "IfcQuantityTime": "IFCTIMEMEASURE",
    "IfcQuantityNumber": "IFCNUMERICMEASURE",
}
#: Measures IDS compares in SI units (metre, square metre, cubic metre): the power of the file's length unit.
SI_POWER = {"IFCLENGTHMEASURE": 1, "IFCPOSITIVELENGTHMEASURE": 1, "IFCAREAMEASURE": 2, "IFCVOLUMEMEASURE": 3}
PART_OF = ("IFCRELAGGREGATES", "IFCRELCONTAINEDINSPATIALSTRUCTURE", "IFCRELNESTS")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, name: str) -> ET.Element | None:
    for c in el:
        if _local(c.tag) == name:
            return c
    return None


def _children(el: ET.Element, name: str) -> list[ET.Element]:
    return [c for c in el if _local(c.tag) == name]


def _text(el: ET.Element | None) -> str | None:
    if el is None:
        return None
    t = (el.text or "").strip()
    return t or None


# ---------------------------------------------------------------- reading


def _value(el: ET.Element | None) -> dict[str, Any] | None:
    """An IDS value: {"simple": "x"} or {"base": "xs:string", "enumeration": [...], "pattern": [...], "minInclusive": "1", ...}."""
    if el is None:
        return None
    simple = _child(el, "simpleValue")
    if simple is not None:
        return {"simple": (simple.text or "").strip()}
    r = _child(el, "restriction")
    if r is None:
        return None
    out: dict[str, Any] = {"base": r.get("base") or ""}
    for c in r:
        k = _local(c.tag)
        v = c.get("value")
        if v is None:
            continue
        if k in ("enumeration", "pattern"):
            out.setdefault(k, []).append(v)
        elif k in BOUNDS or k in LENGTHS:
            out[k] = v
        else:
            out.setdefault("unsupported", []).append(k)
    return out


def _facet(el: ET.Element) -> dict[str, Any]:
    kind = _local(el.tag)
    f: dict[str, Any] = {"facet": kind}
    if el.get("cardinality"):
        f["cardinality"] = el.get("cardinality")
    if el.get("dataType"):
        f["dataType"] = el.get("dataType", "").upper()
    if el.get("relation"):
        f["relation"] = el.get("relation", "").upper()
    if el.get("instructions"):
        f["instructions"] = el.get("instructions")
    for name in ("name", "predefinedType", "propertySet", "baseName", "value", "system"):
        v = _value(_child(el, name))
        if v is not None:
            f[name] = v
    if kind == "partOf":
        ent = _child(el, "entity")
        if ent is not None:
            f["entity"] = _facet(ent)
    return f


def _facets(el: ET.Element | None) -> list[dict[str, Any]]:
    if el is None:
        return []
    out = [_facet(c) for c in el if _local(c.tag) in FACETS]
    out += [{"facet": _local(c.tag), "unknown": True} for c in el if _local(c.tag) not in FACETS]
    return out


def _occurs(v: str | None, default: int | None) -> int | None:
    if v is None:
        return default
    if v == "unbounded":
        return None
    return int(v)


def ids_parse(text: bytes) -> dict[str, Any]:
    """The IDS document as plain data. Raises ValueError when it is not an IDS file."""
    try:
        root = ET.fromstring(text)
    except ET.ParseError as e:
        raise ValueError(f"not valid XML: {e}") from None
    if _local(root.tag) != "ids":
        raise ValueError(f"not an IDS file: the root element is <{_local(root.tag)}>, expected <ids>")
    info = _child(root, "info")
    meta = {k: _text(_child(info, k)) for k in ("title", "copyright", "version", "description", "author", "date", "purpose", "milestone")} if info is not None else {}
    specs_el = _child(root, "specifications")
    if specs_el is None:
        raise ValueError("not an IDS file: no <specifications>")
    specs: list[dict[str, Any]] = []
    for s in _children(specs_el, "specification"):
        app = _child(s, "applicability")
        req = _child(s, "requirements")
        specs.append({
            "name": s.get("name") or "",
            "identifier": s.get("identifier"),
            "description": s.get("description"),
            "instructions": s.get("instructions"),
            "ifcVersion": (s.get("ifcVersion") or "").split(),
            "minOccurs": _occurs(app.get("minOccurs") if app is not None else None, 0),
            "maxOccurs": _occurs(app.get("maxOccurs") if app is not None else None, None),
            "applicability": _facets(app),
            "requirements": _facets(req),
            "requirementsDescription": req.get("description") if req is not None else None,
        })
    return {**{k: v for k, v in meta.items() if v}, "specifications": specs}


def ids_read(path: str) -> dict[str, Any]:
    size = os.path.getsize(path)
    if size > MAX_IDS_BYTES:
        raise ValueError(f"the IDS file is {size} bytes; the limit is {MAX_IDS_BYTES}")
    with open(path, "rb") as fh:
        data = fh.read()
    out = ids_parse(data)
    out["sha256"] = hashlib.sha256(data).hexdigest()
    return out


# ---------------------------------------------------------------- matching values


def _num(v: Any) -> float | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v))
    except (TypeError, ValueError):
        return None


def _as_text(v: Any) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def _same(actual: Any, wanted: str) -> bool:
    """simpleValue: numbers compare as numbers (with a small tolerance), booleans as true/false, the rest as text."""
    if isinstance(actual, bool):
        return wanted.strip().lower() in (("true", "1") if actual else ("false", "0"))
    a, w = _num(actual), _num(wanted)
    if isinstance(actual, (int, float)) and a is not None and w is not None:
        return math.isclose(a, w, rel_tol=1e-6, abs_tol=1e-9)
    return _as_text(actual) == wanted


class Unsupported(Exception):
    pass


def value_matches(spec: dict[str, Any] | None, actual: Any) -> bool:
    """Whether a value fits an IDS value. No spec: any value that exists fits."""
    if spec is None:
        return True
    if "simple" in spec:
        return _same(actual, spec["simple"])
    if spec.get("unsupported"):
        raise Unsupported(f"restriction {', '.join(spec['unsupported'])}")
    text = _as_text(actual)
    if "enumeration" in spec and not any(_same(actual, e) for e in spec["enumeration"]):
        return False
    for p in spec.get("pattern", []):
        try:
            if not re.fullmatch(p, text):
                return False
        except re.error:
            raise Unsupported(f"pattern {p!r}") from None
    if any(k in spec for k in BOUNDS):
        a = _num(actual)
        if a is None:
            return False
        for k, ok in (("minInclusive", lambda x, b: x >= b), ("maxInclusive", lambda x, b: x <= b), ("minExclusive", lambda x, b: x > b), ("maxExclusive", lambda x, b: x < b)):
            if k in spec:
                b = _num(spec[k])
                if b is None or not ok(a, b):
                    return False
    n = len(text)
    if "length" in spec and n != int(spec["length"]):
        return False
    if "minLength" in spec and n < int(spec["minLength"]):
        return False
    if "maxLength" in spec and n > int(spec["maxLength"]):
        return False
    return True


def _name_matches(spec: dict[str, Any] | None, name: str | None) -> bool:
    """A name (class, property set, property): upper-case compare for classes is done by the caller."""
    if spec is None:
        return True
    if name is None:
        return False
    return value_matches(spec, name)


# ---------------------------------------------------------------- reading the IFC


def _empty(v: Any) -> bool:
    return v is None or (isinstance(v, str) and v == "")


def element_props(el: Any, length_scale: float = 1.0) -> dict[str, dict[str, tuple[Any, str | None]]]:
    """
    Property and quantity sets of an element, type values first, the element's own over them: {pset: {name: (value, IFC type)}}.
    Lengths, areas and volumes are given in SI units (IDS 1.0 compares in SI): `length_scale` is the file's length unit in metres.
    """
    import ifcopenshell.util.element as eu

    out: dict[str, dict[str, tuple[Any, str | None]]] = {}

    def si(v: Any, t: str | None) -> Any:
        power = SI_POWER.get(t or "")
        if power and isinstance(v, (int, float)) and not isinstance(v, bool) and length_scale != 1.0:
            return v * length_scale**power
        return v

    def add(d: Any) -> None:
        if d is None:
            return
        if d.is_a("IfcPropertySet"):
            ps = out.setdefault(d.Name, {})
            for p in d.HasProperties or ():
                if p.is_a("IfcPropertySingleValue"):
                    v = p.NominalValue
                    t = v.is_a().upper() if v is not None else None
                    ps[p.Name] = (si(v.wrappedValue, t) if v is not None else None, t)
                elif p.is_a("IfcPropertyEnumeratedValue"):
                    vals = p.EnumerationValues or ()
                    ps[p.Name] = (vals[0].wrappedValue if vals else None, vals[0].is_a().upper() if vals else None)
                elif p.is_a("IfcPropertyListValue"):
                    vals = p.ListValues or ()
                    ps[p.Name] = (vals[0].wrappedValue if vals else None, vals[0].is_a().upper() if vals else None)
                else:
                    ps[p.Name] = (None, None)
        elif d.is_a("IfcElementQuantity"):
            ps = out.setdefault(d.Name, {})
            for q in d.Quantities or ():
                t = QUANTITY_TYPES.get(q.is_a())
                if t:
                    ps[q.Name] = (si(q[3], t), t)

    typ = eu.get_type(el)
    if typ is not None and typ != el:
        for d in getattr(typ, "HasPropertySets", None) or ():
            add(d)
    for rel in getattr(el, "IsDefinedBy", None) or ():
        if rel.is_a("IfcRelDefinesByProperties"):
            add(rel.RelatingPropertyDefinition)
    if el.is_a("IfcTypeObject"):
        for d in getattr(el, "HasPropertySets", None) or ():
            add(d)
    return out


def _attr(el: Any, name: str) -> tuple[bool, Any]:
    try:
        info = el.get_info(recursive=False, include_identifier=False)
    except Exception:  # noqa: BLE001 - a broken entity has no attributes to read
        return False, None
    if name not in info:
        return False, None
    v = info[name]
    if hasattr(v, "is_a"):
        # An entity (OwnerHistory, a placement …): it exists; its value cannot be compared as text.
        return True, None
    if isinstance(v, tuple):
        return (len(v) > 0), None
    return (not _empty(v)), v


def _predefined(el: Any) -> str | None:
    import ifcopenshell.util.element as eu

    try:
        p = eu.get_predefined_type(el)
    except Exception:  # noqa: BLE001
        p = getattr(el, "PredefinedType", None)
    return str(p) if p else None


def _entity_matches(f: dict[str, Any], el: Any) -> bool:
    if not _name_matches(f.get("name"), el.is_a().upper()):
        return False
    if "predefinedType" in f:
        p = _predefined(el)
        return p is not None and value_matches(f["predefinedType"], p)
    return True


def _classifications(el: Any) -> list[tuple[str | None, str | None]]:
    """(system name, reference code) of each classification reference of the element or its type."""
    import ifcopenshell.util.classification as cu

    out: list[tuple[str | None, str | None]] = []
    for ref in cu.get_references(el) or ():
        system = cu.get_classification(ref)
        code = getattr(ref, "Identification", None) or getattr(ref, "ItemReference", None)
        out.append((getattr(system, "Name", None) if system is not None else None, code))
    return out


def _materials(el: Any) -> list[str]:
    import ifcopenshell.util.element as eu

    names: list[str] = []
    m = eu.get_material(el, should_skip_usage=True)
    if m is not None:
        for attr in ("Name", "LayerSetName", "Category"):
            v = getattr(m, attr, None)
            if v:
                names.append(v)
    for mat in eu.get_materials(el) or ():
        for attr in ("Name", "Category"):
            v = getattr(mat, attr, None)
            if v:
                names.append(v)
    return names


def _parents(el: Any, relation: str | None) -> list[Any]:
    """The wholes the element is part of, directly and up the tree, by one relation or any of PART_OF."""
    import ifcopenshell.util.element as eu

    rels = [relation] if relation else list(PART_OF)
    out: list[Any] = []
    seen: set[int] = set()
    todo = [el]
    while todo:
        cur = todo.pop()
        for r in rels:
            if r == "IFCRELAGGREGATES":
                p = eu.get_aggregate(cur)
            elif r == "IFCRELCONTAINEDINSPATIALSTRUCTURE":
                p = eu.get_container(cur)
            elif r == "IFCRELNESTS":
                p = eu.get_nest(cur)
            else:
                raise Unsupported(f"partOf relation {r}")
            if p is not None and p.id() not in seen:
                seen.add(p.id())
                out.append(p)
                todo.append(p)
    return out


def facet_holds(f: dict[str, Any], el: Any, props: Callable[[], dict[str, dict[str, tuple[Any, str | None]]]]) -> tuple[bool, str]:
    """Whether the element has what the facet describes, and in words what was found. Raises Unsupported."""
    kind = f["facet"]
    if f.get("unknown"):
        raise Unsupported(f"facet <{kind}>")
    if kind == "entity":
        ok = _entity_matches(f, el)
        return ok, f"is {el.is_a()}" + (f" ({_predefined(el)})" if "predefinedType" in f else "")
    if kind == "attribute":
        name = f.get("name", {})
        if "simple" not in name:
            raise Unsupported("attribute name as a restriction")
        has, v = _attr(el, name["simple"])
        if not has:
            return False, f"has no {name['simple']}"
        if "value" in f and v is None:
            return False, f"{name['simple']} is not a simple value"
        return value_matches(f.get("value"), v), f"{name['simple']} is {_as_text(v)!r}" if v is not None else f"has {name['simple']}"
    if kind == "property":
        found: list[str] = []
        for pset, values in props().items():
            if not _name_matches(f.get("propertySet"), pset):
                continue
            for pname, (v, t) in values.items():
                if not _name_matches(f.get("baseName"), pname) or _empty(v):
                    continue
                if f.get("dataType") and t != f["dataType"]:
                    found.append(f"{pset}.{pname} is {t}, not {f['dataType']}")
                    continue
                if value_matches(f.get("value"), v):
                    return True, f"{pset}.{pname} = {_as_text(v)!r}"
                found.append(f"{pset}.{pname} = {_as_text(v)!r}")
        return False, "; ".join(found) if found else "property not found"
    if kind == "classification":
        refs = _classifications(el)
        for system, code in refs:
            if _name_matches(f.get("system"), system) and ("value" not in f or (code is not None and value_matches(f["value"], code))):
                return True, f"classified {system}: {code}"
        return False, ("classified " + ", ".join(f"{s}: {c}" for s, c in refs)) if refs else "no classification"
    if kind == "material":
        names = _materials(el)
        if not names:
            return False, "no material"
        if "value" not in f:
            return True, f"material {names[0]}"
        for n in names:
            if value_matches(f["value"], n):
                return True, f"material {n}"
        return False, "material " + ", ".join(names)
    if kind == "partOf":
        ent = f.get("entity")
        for p in _parents(el, f.get("relation")):
            if ent is None or _entity_matches(ent, p):
                return True, f"part of {p.is_a()} {getattr(p, 'Name', '') or ''}".strip()
        return False, "not part of the given entity"
    raise Unsupported(f"facet <{kind}>")


# ---------------------------------------------------------------- checking


def _requirement(f: dict[str, Any], el: Any, props: Callable[[], Any]) -> str | None:
    """Why the element fails one requirement facet, or None."""
    card = f.get("cardinality", "required")
    ok, seen = facet_holds(f, el, props)
    if f["facet"] in ("attribute", "property", "classification", "material", "partOf") and card == "optional":
        # Optional: when it is there, it must fit. "Not there" passes.
        if ok:
            return None
        if f["facet"] == "property" and seen != "property not found":
            return f"{_describe(f)}: {seen}"
        if f["facet"] == "attribute" and not seen.startswith("has no"):
            return f"{_describe(f)}: {seen}"
        return None
    if card == "prohibited":
        return f"{_describe(f)} is prohibited, but {seen}" if ok else None
    return None if ok else f"{_describe(f)}: {seen}"


def _vtext(v: dict[str, Any] | None) -> str:
    if v is None:
        return "any"
    if "simple" in v:
        return v["simple"]
    parts = []
    if "enumeration" in v:
        parts.append(" | ".join(v["enumeration"]))
    if "pattern" in v:
        parts.append("pattern " + " ".join(v["pattern"]))
    for k in BOUNDS + LENGTHS:
        if k in v:
            parts.append(f"{k} {v[k]}")
    return ", ".join(parts) or "a restriction"


def _describe(f: dict[str, Any]) -> str:
    k = f["facet"]
    if k == "entity":
        return f"entity {_vtext(f.get('name'))}" + (f" ({_vtext(f['predefinedType'])})" if "predefinedType" in f else "")
    if k == "attribute":
        return f"attribute {_vtext(f.get('name'))}" + (f" = {_vtext(f['value'])}" if "value" in f else "")
    if k == "property":
        return f"property {_vtext(f.get('propertySet'))}.{_vtext(f.get('baseName'))}" + (f" = {_vtext(f['value'])}" if "value" in f else "") + (f" ({f['dataType']})" if f.get("dataType") else "")
    if k == "classification":
        return f"classification {_vtext(f.get('system'))}" + (f" {_vtext(f['value'])}" if "value" in f else "")
    if k == "material":
        return "material" + (f" {_vtext(f['value'])}" if "value" in f else "")
    if k == "partOf":
        return f"part of {_describe(f['entity']) if f.get('entity') else 'something'}" + (f" by {f['relation']}" if f.get("relation") else "")
    return k


def check_spec(spec: dict[str, Any], model: Any, schema: str, length_scale: float = 1.0) -> dict[str, Any]:
    out: dict[str, Any] = {"name": spec["name"], "identifier": spec.get("identifier"), "description": spec.get("description"), "applicable": 0, "passed": 0, "failed_count": 0, "failed": [], "unsupported": []}
    versions = [v.upper() for v in spec.get("ifcVersion") or []]
    if versions and schema.upper() not in versions and not any(schema.upper().startswith(v) for v in versions):
        out.update(status="skipped", reason=f"the specification is for {', '.join(versions)}; the file is {schema}")
        return out
    app = spec["applicability"]
    unsupported = [a for a in app + spec["requirements"] if a.get("unknown")]
    if unsupported:
        out["unsupported"] = sorted({f"facet <{u['facet']}>" for u in unsupported})
        out["status"] = "not_checked"
        return out
    # Narrow by the entity facet first (it is the cheap one), then the rest.
    ent = next((a for a in app if a["facet"] == "entity" and "simple" in a.get("name", {})), None)
    if ent is not None:
        try:
            candidates = [e for e in model.by_type(ent["name"]["simple"], include_subtypes=False)]
        except RuntimeError:
            candidates = []
    else:
        candidates = [e for e in model if e.is_a("IfcRoot")]
    for el in candidates:
        cache: dict[str, Any] = {}

        def props(el: Any = el, cache: dict[str, Any] = cache) -> Any:
            if "p" not in cache:
                cache["p"] = element_props(el, length_scale)
            return cache["p"]

        try:
            if not all(facet_holds(a, el, props)[0] for a in app):
                continue
        except Unsupported as e:
            if str(e) not in out["unsupported"]:
                out["unsupported"].append(str(e))
            continue
        out["applicable"] += 1
        reasons: list[str] = []
        for r in spec["requirements"]:
            try:
                why = _requirement(r, el, props)
            except Unsupported as e:
                if str(e) not in out["unsupported"]:
                    out["unsupported"].append(str(e))
                continue
            if why:
                reasons.append(why)
        if reasons:
            out["failed_count"] += 1
            if len(out["failed"]) < MAX_FAILURES:
                out["failed"].append({"guid": getattr(el, "GlobalId", None), "ifc_class": el.is_a(), "name": getattr(el, "Name", None), "id": el.id(), "reasons": reasons})
        else:
            out["passed"] += 1
    lo, hi = spec.get("minOccurs", 0) or 0, spec.get("maxOccurs")
    occurs_problem = None
    if out["applicable"] < lo:
        occurs_problem = f"{out['applicable']} applicable element(s), at least {lo} required"
    elif hi is not None and out["applicable"] > hi:
        occurs_problem = "applicable elements are prohibited" if hi == 0 else f"{out['applicable']} applicable element(s), at most {hi} allowed"
    if occurs_problem:
        out["occurs_problem"] = occurs_problem
    if out["unsupported"] and not out["failed_count"] and not occurs_problem:
        out["status"] = "not_checked"
    else:
        out["status"] = "fail" if out["failed_count"] or occurs_problem else "pass"
    return out


def ids_check(ids_path: str, ifc_path: str, progress: Progress | None = None) -> dict[str, Any]:
    """Checks an IFC file with an IDS file. One result per specification."""
    import ifcopenshell

    ids = ids_read(ids_path)
    if progress:
        progress({"stage": "opening the IFC file"})
    model = ifcopenshell.open(ifc_path)
    schema = model.schema_identifier if hasattr(model, "schema_identifier") else model.schema
    import ifcopenshell.util.unit as uu

    try:
        scale = float(uu.calculate_unit_scale(model))
    except Exception:  # noqa: BLE001 - no unit assignment: values as written
        scale = 1.0
    results = []
    total = len(ids["specifications"])
    for i, spec in enumerate(ids["specifications"]):
        if progress:
            progress({"stage": "checking specifications", "done": i, "total": total})
        results.append(check_spec(spec, model, str(schema), scale))
    counts = {k: sum(1 for r in results if r["status"] == k) for k in ("pass", "fail", "not_checked", "skipped")}
    return {
        "ids": {k: ids.get(k) for k in ("title", "version", "author", "date") if ids.get(k)},
        "ids_sha256": ids["sha256"],
        "ifc_schema": str(schema),
        "length_unit_m": scale,
        "counts": counts,
        "specifications": results,
        "checker": "t3lab-ids/1 (T3Lab's own IDS 1.0 checker; not ifctester)",
    }
