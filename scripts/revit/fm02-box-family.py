# -*- coding: utf-8 -*-
# T3Lab Harness · FM02 spike (roadmap/z-family-in-chat.md): build a parametric box family from a
# family spec, flex every type, and save it as .rfa. No model writes this code: later (FM04) the
# Core fills SPEC from the user's family form and sends this same template.
#
# How to run (one Revit at a time, every Revit version the Harness supports, 2022-2027):
#   send_code_to_revit  code = this whole file, transaction = false,
#                       purpose = "FM02 box family spike"
#   transaction must be false: a family document is opened and saved outside the project's transaction.
# What it changes: nothing in the open project unless LOAD_INTO_PROJECT = True. It creates a new
# family document from the Generic Model template, and with MODE = "save" writes one new .rfa
# (never overwrites). Send the JSON result back to the thread.
import json
import os
import re
import clr

SPEC = json.loads(r'''
{
  "schema": "t3lab.familyspec/1",
  "name": "T3 Spike Box",
  "category": "PlumbingFixtures",
  "template": null,
  "parameters": [
    {"name": "Width",  "kind": "length", "scope": "type", "value_mm": 600, "source": {"assumed": true}},
    {"name": "Depth",  "kind": "length", "scope": "type", "value_mm": 450, "source": {"assumed": true}},
    {"name": "Height", "kind": "length", "scope": "type", "value_mm": 850, "source": {"assumed": true}}
  ],
  "types": [
    {"name": "600x450x850",  "values_mm": {"Width": 600,  "Depth": 450, "Height": 850}},
    {"name": "800x500x850",  "values_mm": {"Width": 800,  "Depth": 500, "Height": 850}},
    {"name": "1000x550x900", "values_mm": {"Width": 1000, "Depth": 550, "Height": 900}}
  ]
}
''')

MODE = "save"              # "save": build, flex, save .rfa · "dry_run": build, flex, close without saving
OUT_DIR = None             # None: <folder of the open project>\families, else %TEMP%\T3Lab\families
LOAD_INTO_PROJECT = False  # True: also load the .rfa into the open project (one Undo step) and check it
TOL_MM = 0.5               # a flexed size further than this from the spec is an error

FT_MM = 304.8
CATEGORIES = {
    "PlumbingFixtures": BuiltInCategory.OST_PlumbingFixtures,
    "GenericModels": BuiltInCategory.OST_GenericModel,
    "Furniture": BuiltInCategory.OST_Furniture,
    "SpecialtyEquipment": BuiltInCategory.OST_SpecialityEquipment,
}
TEMPLATE_RX = re.compile(r"^(metric |m_)?generic model\.rft$", re.I)

report = {"spike": "FM02", "revit_version": revit_version, "mode": MODE, "template": None,
          "rfa": None, "types": [], "flex": [], "loaded": None, "warnings": [], "errors": []}


def to_ft(mm_value):
    return mm_value / FT_MM


def to_mm(ft_value):
    return round(ft_value * FT_MM, 3)


class Collector(IFailuresPreprocessor):
    """Keeps every warning and error text of one transaction; an error rolls the transaction back."""

    def __init__(self):
        self.messages = []
        self.has_error = False

    def PreprocessFailures(self, fa):
        for m in fa.GetFailureMessages():
            if m.GetSeverity() == FailureSeverity.Warning:
                self.messages.append("warning: " + m.GetDescriptionText())
                fa.DeleteWarning(m)
            else:
                self.messages.append("error: " + m.GetDescriptionText())
                self.has_error = True
        if self.has_error:
            return FailureProcessingResult.ProceedWithRollBack
        return FailureProcessingResult.Continue


def run_tx(document, name, fn):
    """Runs fn() in its own transaction. Returns (value, committed, messages)."""
    t = Transaction(document, name)
    col = Collector()
    opts = t.GetFailureHandlingOptions()
    opts.SetFailuresPreprocessor(col)
    opts.SetClearAfterRollback(True)
    t.SetFailureHandlingOptions(opts)
    t.Start()
    try:
        value = fn()
    except Exception:
        if t.GetStatus() == TransactionStatus.Started:
            t.RollBack()
        raise
    status = t.Commit()
    return value, status == TransactionStatus.Committed and not col.has_error, col.messages


def find_template():
    given = SPEC.get("template")
    if given:
        if os.path.isfile(given):
            return given
        raise Exception("SPEC template not found: " + given)
    roots = []
    if app.FamilyTemplatePath:
        roots.append(app.FamilyTemplatePath)
    base = os.path.join(os.environ.get("ProgramData", r"C:\ProgramData"), "Autodesk",
                        "RVT " + str(revit_version), "Family Templates")
    roots += [os.path.join(base, "English"), os.path.join(base, "English_I"), base]
    for root in roots:
        if not os.path.isdir(root):
            continue
        for dirpath, _dirs, files in os.walk(root):
            for f in sorted(files):
                if TEMPLATE_RX.match(f):
                    return os.path.join(dirpath, f)
    raise Exception("No Generic Model family template (.rft) found in: " + "; ".join(roots) +
                    ". Set SPEC template to the full path of the Generic Model template of this Revit.")


def first_of(document, cls, test):
    for e in FilteredElementCollector(document).OfClass(cls):
        if test(e):
            return e
    return None


def center_plane(document, axis):
    """The template's centre reference plane across X (axis 'x') or across Y ('y'), found by geometry, not by name."""
    def test(rp):
        n, p = rp.Normal, rp.BubbleEnd
        if axis == "x":
            return abs(abs(n.X) - 1) < 1e-6 and abs(p.X) < 1e-6
        return abs(abs(n.Y) - 1) < 1e-6 and abs(p.Y) < 1e-6
    return first_of(document, ReferencePlane, test)


def solid_extents_mm(element):
    opt = Options()
    opt.ComputeReferences = False
    xs, ys, zs = [], [], []
    for g in element.get_Geometry(opt):
        if isinstance(g, Solid) and g.Volume > 0:
            for edge in g.Edges:
                for p in edge.Tessellate():
                    xs.append(p.X)
                    ys.append(p.Y)
                    zs.append(p.Z)
    if not xs:
        return None
    return {"Width": to_mm(max(xs) - min(xs)), "Depth": to_mm(max(ys) - min(ys)), "Height": to_mm(max(zs) - min(zs))}


def deviations(got, want):
    out = {}
    for k in ("Width", "Depth", "Height"):
        out[k] = None if got is None else round(abs(got[k] - want[k]), 3)
    return out


def build(fam):
    mgr = fam.FamilyManager
    names = [p["name"] for p in SPEC["parameters"]]
    for need in ("Width", "Depth", "Height"):
        if need not in names:
            raise Exception("The box spike needs a parameter named " + need)
    cat_key = SPEC.get("category", "GenericModels")
    if cat_key not in CATEGORIES:
        raise Exception("Unknown category " + cat_key + "; use one of " + ", ".join(sorted(CATEGORIES)))
    fam.OwnerFamily.FamilyCategory = Category.GetCategory(fam, CATEGORIES[cat_key])

    params = {}
    for p in SPEC["parameters"]:
        if p.get("kind", "length") != "length":
            raise Exception("The box spike only makes length parameters: " + p["name"])
        params[p["name"]] = mgr.AddParameter(p["name"], GroupTypeId.Geometry, SpecTypeId.Length,
                                             p.get("scope") == "instance")

    first = SPEC["types"][0]
    if mgr.CurrentType is None:
        mgr.NewType(first["name"])
    else:
        mgr.RenameCurrentType(first["name"])
    v = first["values_mm"]
    W, D, H = to_ft(v["Width"]), to_ft(v["Depth"]), to_ft(v["Height"])
    for n in ("Width", "Depth", "Height"):
        mgr.Set(params[n], to_ft(v[n]))

    plan = first_of(fam, ViewPlan, lambda vw: not vw.IsTemplate and vw.ViewType == ViewType.FloorPlan)
    if plan is None:
        raise Exception("The template has no floor plan view")
    level = first_of(fam, Level, lambda lv: abs(lv.Elevation) < 1e-6)

    L = to_ft(1500)
    create = fam.FamilyCreate

    def plane_x(x, name):
        rp = create.NewReferencePlane(XYZ(x, -L, 0), XYZ(x, L, 0), XYZ.BasisZ, plan)
        rp.Name = name
        return rp

    def plane_y(y, name):
        rp = create.NewReferencePlane(XYZ(-L, y, 0), XYZ(L, y, 0), XYZ.BasisZ, plan)
        rp.Name = name
        return rp

    planes = {"Left": plane_x(-W / 2, "Left"), "Right": plane_x(W / 2, "Right"),
              "Front": plane_y(-D / 2, "Front"), "Back": plane_y(D / 2, "Back")}

    def dim(refs, p0, p1, label=None, equal=False):
        arr = ReferenceArray()
        for r in refs:
            arr.Append(r.GetReference())
        d = create.NewLinearDimension(plan, Line.CreateBound(p0, p1), arr)
        if label is not None:
            d.FamilyLabel = label
        if equal:
            d.AreSegmentsEqual = True
        return d

    off1, off2 = to_ft(300), to_ft(600)
    dim([planes["Left"], planes["Right"]], XYZ(-W / 2, -D / 2 - off2, 0), XYZ(W / 2, -D / 2 - off2, 0), params["Width"])
    dim([planes["Front"], planes["Back"]], XYZ(W / 2 + off2, -D / 2, 0), XYZ(W / 2 + off2, D / 2, 0), params["Depth"])
    for axis, a, b, p0, p1 in (
            ("x", "Left", "Right", XYZ(-W / 2, -D / 2 - off1, 0), XYZ(W / 2, -D / 2 - off1, 0)),
            ("y", "Front", "Back", XYZ(W / 2 + off1, -D / 2, 0), XYZ(W / 2 + off1, D / 2, 0))):
        c = center_plane(fam, axis)
        if c is None:
            report["warnings"].append("No centre plane across " + axis.upper() + ": the box is not kept centred (no EQ).")
            continue
        try:
            dim([planes[a], c, planes[b]], p0, p1, equal=True)
        except Exception as ex:
            report["warnings"].append("EQ dimension " + a + "/" + b + " failed: " + str(ex))

    profile = CurveArray()
    pts = [XYZ(-W / 2, -D / 2, 0), XYZ(W / 2, -D / 2, 0), XYZ(W / 2, D / 2, 0), XYZ(-W / 2, D / 2, 0)]
    for i in range(4):
        profile.Append(Line.CreateBound(pts[i], pts[(i + 1) % 4]))
    loops = CurveArrArray()
    loops.Append(profile)
    if level is not None:
        sketch = SketchPlane.Create(fam, level.Id)
    else:
        sketch = SketchPlane.Create(fam, Plane.CreateByNormalAndOrigin(XYZ.BasisZ, XYZ.Zero))
        report["warnings"].append("No level at 0 in the template: the box sits on a free sketch plane.")
    ext = create.NewExtrusion(True, loops, sketch, H)
    ext.get_Parameter(BuiltInParameter.EXTRUSION_START_PARAM).Set(0.0)
    mgr.AssociateElementParameterToFamilyParameter(ext.get_Parameter(BuiltInParameter.EXTRUSION_END_PARAM), params["Height"])
    fam.Regenerate()

    opt = Options()
    opt.ComputeReferences = True
    faces = {}
    want = {"Right": XYZ.BasisX, "Left": XYZ.BasisX.Negate(), "Back": XYZ.BasisY, "Front": XYZ.BasisY.Negate()}
    for g in ext.get_Geometry(opt):
        if isinstance(g, Solid):
            for f in g.Faces:
                if isinstance(f, PlanarFace):
                    for key, n in want.items():
                        if f.FaceNormal.IsAlmostEqualTo(n):
                            faces[key] = f.Reference
    for key in ("Left", "Right", "Front", "Back"):
        if key not in faces:
            raise Exception("Box face not found: " + key)
        align = create.NewAlignment(plan, planes[key].GetReference(), faces[key])
        align.IsLocked = True

    for t in SPEC["types"][1:]:
        mgr.NewType(t["name"])
        for n in ("Width", "Depth", "Height"):
            mgr.Set(params[n], to_ft(t["values_mm"][n]))
    return ext


def type_by_name(mgr, name):
    for t in mgr.Types:
        if t.Name == name:
            return t
    return None


def out_folder():
    if OUT_DIR:
        return OUT_DIR
    if doc is not None and not doc.IsFamilyDocument and doc.PathName:
        return os.path.join(os.path.dirname(doc.PathName), "families")
    return os.path.join(os.environ.get("TEMP", r"C:\Temp"), "T3Lab", "families")


def free_path(folder, name):
    safe = re.sub(r'[\\/:*?"<>|]+', "_", name).strip() or "family"
    path = os.path.join(folder, safe + ".rfa")
    i = 2
    while os.path.exists(path):
        path = os.path.join(folder, safe + " (" + str(i) + ").rfa")
        i += 1
    return path


def check_loaded(path):
    ref = clr.Reference[Family]()
    def load():
        ok = doc.LoadFamily(path, ref)
        return ok
    ok, committed, msgs = run_tx(doc, "Load " + SPEC["name"], load)
    result = {"loaded": bool(ok) and committed, "messages": msgs, "types": []}
    if not result["loaded"] or ref.Value is None:
        return result
    for sid in ref.Value.GetFamilySymbolIds():
        sym = doc.GetElement(sid)
        name = sym.get_Parameter(BuiltInParameter.SYMBOL_NAME_PARAM).AsString()
        spec_t = [t for t in SPEC["types"] if t["name"] == name]
        got = {}
        for n in ("Width", "Depth", "Height"):
            p = sym.LookupParameter(n)
            got[n] = None if p is None else to_mm(p.AsDouble())
        row = {"type": name, "got_mm": got}
        if spec_t:
            row["deviation_mm"] = {n: (None if got[n] is None else round(abs(got[n] - spec_t[0]["values_mm"][n]), 3))
                                   for n in got}
            if any(d is None or d > TOL_MM for d in row["deviation_mm"].values()):
                report["errors"].append("Loaded type " + name + " differs from the spec by more than " + str(TOL_MM) + " mm")
        result["types"].append(row)
    return result


template = find_template()
report["template"] = template
fam = app.NewFamilyDocument(template)
try:
    ext, ok, msgs = run_tx(fam, "Build " + SPEC["name"], lambda: build(fam))
    report["warnings"] += msgs
    if not ok:
        raise Exception("The build transaction did not commit: " + "; ".join(msgs))
    mgr = fam.FamilyManager
    report["types"] = [t.Name for t in mgr.Types]

    for t in SPEC["types"]:
        def flex(t=t):
            ft = type_by_name(mgr, t["name"])
            if ft is None:
                raise Exception("Type not found: " + t["name"])
            mgr.CurrentType = ft
            fam.Regenerate()
            return solid_extents_mm(ext)
        try:
            got, committed, msgs = run_tx(fam, "Flex " + t["name"], flex)
        except Exception as ex:
            got, committed, msgs = None, False, ["error: " + str(ex)]
        dev = deviations(got, t["values_mm"])
        bad = (not committed) or any(d is None or d > TOL_MM for d in dev.values())
        report["flex"].append({"type": t["name"], "ok": not bad, "got_mm": got, "deviation_mm": dev, "messages": msgs})
        if bad:
            report["errors"].append("Flex failed for type " + t["name"])

    def back_to_first():
        mgr.CurrentType = type_by_name(mgr, SPEC["types"][0]["name"])
    run_tx(fam, "Current type", back_to_first)

    if MODE == "save":
        folder = out_folder()
        if not os.path.isdir(folder):
            os.makedirs(folder)
        path = free_path(folder, SPEC["name"])
        fam.SaveAs(path, SaveAsOptions())
        report["rfa"] = path
finally:
    fam.Close(False)

if LOAD_INTO_PROJECT and report["rfa"]:
    if doc is None or doc.IsFamilyDocument or doc.IsReadOnly:
        report["warnings"].append("LOAD_INTO_PROJECT skipped: open a project that is not read-only.")
    else:
        report["loaded"] = check_loaded(report["rfa"])

report["ok"] = not report["errors"]
result = report
