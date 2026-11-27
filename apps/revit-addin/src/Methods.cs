using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// Requests from the Harness, run on Revit's UI thread. Every method only reads,
    /// except selection.set, which changes the selection, and changes.apply, which changes
    /// the model only when the user pressed Apply on a change set (see Changes.cs), and
    /// batch.*, which opens and closes files in the background (see Batch.cs).
    /// Every document method takes an optional "document" (see Docs.Resolve); without it,
    /// the active document. Result shapes match apps/core/src/tools/revit.ts. Lengths are in millimetres.
    /// </summary>
    public static class Methods
    {
        delegate object Handler(UIApplication app, Document doc, Dictionary<string, object?> p);

        static readonly Dictionary<string, Handler> Table = new Dictionary<string, Handler>
        {
            ["document.info"] = DocumentInfo,
            ["levels.list"] = Levels,
            ["grids.list"] = Grids,
            ["categories.list"] = Categories,
            ["elements.query"] = Elements,
            ["element.parameters"] = ElementParameters,
            ["types.list"] = Types,
            ["sheets.list"] = Sheets,
            ["views.list"] = Views,
            ["schedules.list"] = Schedules,
            ["schedule.read"] = ScheduleRead,
            ["selection.get"] = SelectionGet,
            ["selection.set"] = SelectionSet,
            ["warnings.list"] = Warnings,
            ["changes.preview"] = Changes.Preview,
            ["changes.apply"] = Changes.Apply,
            ["changes.applyToCopy"] = Changes.ApplyToCopy,
            ["elements.values"] = Inspect.Values,
        };

        /// <summary>Requests that change a model: only to a writable project document.</summary>
        static readonly HashSet<string> Writes = new HashSet<string> { "changes.preview", "changes.apply", "changes.applyToCopy" };

        /// <summary>Requests about files, not about an open document.</summary>
        static readonly Dictionary<string, Func<UIApplication, Dictionary<string, object?>, object>> FileTable = new Dictionary<string, Func<UIApplication, Dictionary<string, object?>, object>>
        {
            ["documents.list"] = (app, p) => new Dictionary<string, object?> { ["items"] = App.DocumentList(app.Application, app.ActiveUIDocument?.Document) },
            ["batch.inspect"] = Batch.Inspect,
            ["batch.open"] = Batch.OpenFile,
            ["batch.close"] = Batch.Close,
            ["batch.closeAll"] = Batch.CloseAll,
            ["batch.dialogs"] = BatchDialogs.Drain,
        };

        public static object Dispatch(UIApplication app, string method, Dictionary<string, object?> p)
        {
            if (FileTable.TryGetValue(method, out var fileHandler)) return fileHandler(app, p);
            if (!Table.TryGetValue(method, out Handler? handler)) throw new InvalidOperationException("Unknown request: " + method + ". Update the T3Lab add-in.");
            Document doc = Docs.Resolve(app, p);
            if (Writes.Contains(method)) Docs.CheckWritable(doc, p);
            // A request on a batch document ("batch:N"): its dialogs are answered and logged (BatchDialogs).
            string? file = Str(p, "document") is string h && h.StartsWith("batch:", StringComparison.Ordinal) ? Batch.PathOfHandle(h) : null;
            if (file == null) return handler(app, doc, p);
            using (BatchDialogs.Watch(app, file, "run"))
            {
                return handler(app, doc, p);
            }
        }

        // ---------- helpers ----------

        static Dictionary<string, object?> Obj() => new Dictionary<string, object?>();

        static Dictionary<string, object?> Page(IEnumerable<Dictionary<string, object?>> items, long? total = null)
        {
            var o = Obj();
            o["items"] = items.ToList();
            if (total.HasValue) o["total"] = total.Value;
            return o;
        }

        static string? Str(Dictionary<string, object?> p, string key) => p.TryGetValue(key, out object? v) && v is string s && s.Length > 0 ? s : null;

        static int Int(Dictionary<string, object?> p, string key, int fallback, int max = int.MaxValue)
        {
            if (!p.TryGetValue(key, out object? v) || v == null) return fallback;
            long n = v is long l ? l : v is double d ? (long)d : fallback;
            return (int)Math.Max(0, Math.Min(n, max));
        }

        static long Id(ElementId id) => id.Value;

        static double Mm(double feet) => Math.Round(UnitUtils.ConvertFromInternalUnits(feet, UnitTypeId.Millimeters), 1);

        static string? NameOf(Document doc, ElementId id) => id == ElementId.InvalidElementId ? null : doc.GetElement(id)?.Name;

        /// <summary>The value as Revit shows it (with units), or the raw value when Revit has no text for it.</summary>
        public static string? Value(Parameter? p)
        {
            if (p == null || !p.HasValue) return null;
            switch (p.StorageType)
            {
                case StorageType.String: return p.AsString();
                case StorageType.ElementId:
                    return p.AsValueString() ?? Id(p.AsElementId()).ToString(CultureInfo.InvariantCulture);
                case StorageType.Integer: return p.AsValueString() ?? p.AsInteger().ToString(CultureInfo.InvariantCulture);
                case StorageType.Double: return p.AsValueString() ?? p.AsDouble().ToString("R", CultureInfo.InvariantCulture);
                default: return null;
            }
        }

        static string BuiltInName(Category c)
        {
            long v = c.Id.Value;
            return v < int.MinValue || v > int.MaxValue || !Enum.IsDefined(typeof(BuiltInCategory), (int)v) ? "" : ((BuiltInCategory)(int)v).ToString();
        }

        /// <summary>Finds a category by display name (as in this Revit language) or built-in name such as OST_Walls.</summary>
        internal static Category FindCategory(Document doc, string name)
        {
            if (name.StartsWith("OST_", StringComparison.OrdinalIgnoreCase) && Enum.TryParse(name, true, out BuiltInCategory bic))
            {
                Category? c = Category.GetCategory(doc, bic);
                if (c != null) return c;
            }
            foreach (Category c in doc.Settings.Categories)
            {
                if (string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase)) return c;
            }
            throw new InvalidOperationException("No category \"" + name + "\". Use revit.categories to see the names in this model, or a built-in name such as OST_Walls.");
        }

        static Level FindLevel(Document doc, string name)
        {
            foreach (Level l in new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>())
            {
                if (string.Equals(l.Name, name, StringComparison.OrdinalIgnoreCase)) return l;
            }
            throw new InvalidOperationException("No level \"" + name + "\". Use revit.levels to see the level names.");
        }

        // ---------- requests ----------

        static object DocumentInfo(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            View? av = Docs.IsActive(app, doc) ? app.ActiveUIDocument?.ActiveView : null;
            var o = Obj();
            o["title"] = doc.Title;
            o["path"] = doc.PathName;
            o["revitVersion"] = app.Application.VersionNumber;
            o["workshared"] = doc.IsWorkshared;
            o["familyDocument"] = doc.IsFamilyDocument;
            o["activeView"] = av == null ? null : av.Name + " (" + av.ViewType + ", id " + Id(av.Id) + ")";
            o["levels"] = (long)new FilteredElementCollector(doc).OfClass(typeof(Level)).GetElementCount();
            o["sheets"] = (long)new FilteredElementCollector(doc).OfClass(typeof(ViewSheet)).GetElementCount();
            o["views"] = (long)new FilteredElementCollector(doc).OfClass(typeof(View)).Cast<View>().Count(v => !v.IsTemplate);
            o["lengthUnit"] = "mm";
            return o;
        }

        static object Levels(UIApplication app, Document doc, Dictionary<string, object?> p) =>
            Page(new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>()
                .OrderBy(l => l.Elevation)
                .Select(l => new Dictionary<string, object?> { ["id"] = Id(l.Id), ["name"] = l.Name, ["elevationMm"] = Mm(l.Elevation) }));

        static object Grids(UIApplication app, Document doc, Dictionary<string, object?> p) =>
            Page(new FilteredElementCollector(doc).OfClass(typeof(Grid)).Cast<Grid>()
                .OrderBy(g => g.Name, StringComparer.OrdinalIgnoreCase)
                .Select(g => new Dictionary<string, object?> { ["id"] = Id(g.Id), ["name"] = g.Name, ["kind"] = g.Curve is Line ? "line" : "arc" }));

        static object Categories(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            var items = new List<Dictionary<string, object?>>();
            foreach (Category c in doc.Settings.Categories)
            {
                if (c.CategoryType != CategoryType.Model) continue;
                int n = new FilteredElementCollector(doc).OfCategoryId(c.Id).WhereElementIsNotElementType().GetElementCount();
                if (n > 0) items.Add(new Dictionary<string, object?> { ["name"] = c.Name, ["builtIn"] = BuiltInName(c), ["count"] = (long)n });
            }
            return Page(items.OrderByDescending(i => (long)i["count"]!));
        }

        static object Elements(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            Category cat = FindCategory(doc, Str(p, "category") ?? throw new InvalidOperationException("category is required"));
            var collector = new FilteredElementCollector(doc).OfCategoryId(cat.Id).WhereElementIsNotElementType();
            string? levelName = Str(p, "level");
            if (levelName != null) collector = collector.WherePasses(new ElementLevelFilter(FindLevel(doc, levelName).Id));
            var names = p.TryGetValue("parameters", out object? pv) && pv is List<object?> list ? list.OfType<string>().ToList() : new List<string>();
            List<Element> all = collector.ToElements().OrderBy(e => e.Id.Value).ToList();
            int offset = Int(p, "offset", 0), limit = Int(p, "limit", 100, 500);
            var items = all.Skip(offset).Take(limit).Select(e =>
            {
                var type = doc.GetElement(e.GetTypeId()) as ElementType;
                var prms = new Dictionary<string, object?>();
                foreach (string n in names) prms[n] = Value(e.LookupParameter(n) ?? type?.LookupParameter(n));
                return new Dictionary<string, object?>
                {
                    ["id"] = Id(e.Id),
                    ["family"] = type?.FamilyName,
                    ["type"] = type?.Name ?? e.Name,
                    ["level"] = NameOf(doc, e.LevelId),
                    ["params"] = prms,
                };
            });
            return Page(items, all.Count);
        }

        static object ElementParameters(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            long id = p.TryGetValue("id", out object? v) && v is long l ? l : throw new InvalidOperationException("id is required");
            Element e = doc.GetElement(new ElementId(id)) ?? throw new InvalidOperationException("No element with id " + id + ".");
            var items = new List<Dictionary<string, object?>>();
            void Add(Element owner, bool isType)
            {
                foreach (Parameter prm in owner.Parameters)
                {
                    items.Add(new Dictionary<string, object?>
                    {
                        ["name"] = prm.Definition.Name,
                        ["value"] = Value(prm),
                        ["group"] = LabelUtils.GetLabelForGroup(prm.Definition.GetGroupTypeId()),
                        ["storage"] = prm.StorageType.ToString(),
                        ["readOnly"] = prm.IsReadOnly,
                        ["isType"] = isType,
                    });
                }
            }
            Add(e, false);
            if (doc.GetElement(e.GetTypeId()) is ElementType t) Add(t, true);
            var o = Page(items.OrderBy(i => (bool)i["isType"]!).ThenBy(i => (string?)i["group"]).ThenBy(i => (string?)i["name"]));
            o["name"] = e.Name;
            o["category"] = e.Category?.Name;
            return o;
        }

        static object Types(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            Category cat = FindCategory(doc, Str(p, "category") ?? throw new InvalidOperationException("category is required"));
            var counts = new FilteredElementCollector(doc).OfCategoryId(cat.Id).WhereElementIsNotElementType()
                .GroupBy(e => e.GetTypeId().Value).ToDictionary(g => g.Key, g => (long)g.Count());
            return Page(new FilteredElementCollector(doc).OfCategoryId(cat.Id).WhereElementIsElementType().Cast<ElementType>()
                .OrderBy(t => t.FamilyName).ThenBy(t => t.Name)
                .Select(t => new Dictionary<string, object?>
                {
                    ["id"] = Id(t.Id),
                    ["family"] = t.FamilyName,
                    ["type"] = t.Name,
                    ["count"] = counts.TryGetValue(t.Id.Value, out long n) ? n : 0L,
                }));
        }

        static object Sheets(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            List<ViewSheet> all = new FilteredElementCollector(doc).OfClass(typeof(ViewSheet)).Cast<ViewSheet>()
                .Where(s => !s.IsPlaceholder && !s.IsTemplate).OrderBy(s => s.SheetNumber, StringComparer.OrdinalIgnoreCase).ToList();
            int offset = Int(p, "offset", 0), limit = Int(p, "limit", 100, 500);
            return Page(all.Skip(offset).Take(limit).Select(s => new Dictionary<string, object?>
            {
                ["id"] = Id(s.Id),
                ["number"] = s.SheetNumber,
                ["name"] = s.Name,
                ["revision"] = Value(s.get_Parameter(BuiltInParameter.SHEET_CURRENT_REVISION)),
                ["issueDate"] = Value(s.get_Parameter(BuiltInParameter.SHEET_ISSUE_DATE)),
                ["drawnBy"] = Value(s.get_Parameter(BuiltInParameter.SHEET_DRAWN_BY)),
                ["checkedBy"] = Value(s.get_Parameter(BuiltInParameter.SHEET_CHECKED_BY)),
                ["views"] = (long)s.GetAllPlacedViews().Count,
            }), all.Count);
        }

        static readonly HashSet<ViewType> HiddenViewTypes = new HashSet<ViewType>
        {
            ViewType.ProjectBrowser, ViewType.SystemBrowser, ViewType.Internal, ViewType.Undefined, ViewType.DrawingSheet,
        };

        static object Views(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            string? typeName = Str(p, "viewType");
            ViewType? only = null;
            if (typeName != null)
            {
                if (!Enum.TryParse(typeName, true, out ViewType vt)) throw new InvalidOperationException("Unknown view type \"" + typeName + "\". Examples: FloorPlan, CeilingPlan, Section, Elevation, ThreeD, Schedule, DraftingView, Legend.");
                only = vt;
            }
            List<View> all = new FilteredElementCollector(doc).OfClass(typeof(View)).Cast<View>()
                .Where(v => !v.IsTemplate && !HiddenViewTypes.Contains(v.ViewType) && (only == null || v.ViewType == only))
                .OrderBy(v => v.ViewType.ToString()).ThenBy(v => v.Name, StringComparer.OrdinalIgnoreCase).ToList();
            int offset = Int(p, "offset", 0), limit = Int(p, "limit", 100, 500);
            return Page(all.Skip(offset).Take(limit).Select(v =>
            {
                long? scale = null;
                try { scale = v.Scale; } catch (Exception) { }
                return new Dictionary<string, object?>
                {
                    ["id"] = Id(v.Id),
                    ["name"] = v.Name,
                    ["viewType"] = v.ViewType.ToString(),
                    ["level"] = v.GenLevel?.Name,
                    ["scale"] = scale,
                    ["sheet"] = Value(v.get_Parameter(BuiltInParameter.VIEWPORT_SHEET_NUMBER)),
                };
            }), all.Count);
        }

        static IEnumerable<ViewSchedule> AllSchedules(Document doc) =>
            new FilteredElementCollector(doc).OfClass(typeof(ViewSchedule)).Cast<ViewSchedule>()
                .Where(s => !s.IsTemplate && !s.IsTitleblockRevisionSchedule);

        static object Schedules(UIApplication app, Document doc, Dictionary<string, object?> p) =>
            Page(AllSchedules(doc).OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase)
                .Select(s => new Dictionary<string, object?> { ["id"] = Id(s.Id), ["name"] = s.Name }));

        /// <summary>
        /// Reads the body of a schedule as text, as Revit shows it. With "Show headers" on,
        /// the first body row is the column headings; empty rows (group spacers) are skipped.
        /// </summary>
        static object ScheduleRead(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            ViewSchedule? vs = null;
            if (p.TryGetValue("id", out object? idv) && idv is long id) vs = doc.GetElement(new ElementId(id)) as ViewSchedule;
            string? name = Str(p, "name");
            if (vs == null && name != null) vs = AllSchedules(doc).FirstOrDefault(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase));
            if (vs == null) throw new InvalidOperationException("Schedule not found. Use revit.schedule without arguments to list them.");

            TableSectionData body = vs.GetTableData().GetSectionData(SectionType.Body);
            int rows = body.NumberOfRows, cols = body.NumberOfColumns;
            var text = new List<string[]>();
            for (int r = 0; r < rows; r++)
            {
                var cells = new string[cols];
                for (int c = 0; c < cols; c++) cells[c] = vs.GetCellText(SectionType.Body, r, c) ?? "";
                text.Add(cells);
            }
            string[] headers;
            if (vs.Definition.ShowHeaders && text.Count > 0)
            {
                headers = text[0];
                text.RemoveAt(0);
            }
            else
            {
                headers = Enumerable.Range(1, cols).Select(i => "Column " + i).ToArray();
            }
            for (int c = 0; c < headers.Length; c++) if (string.IsNullOrWhiteSpace(headers[c])) headers[c] = "Column " + (c + 1);
            List<string[]> data = text.Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
            int offset = Int(p, "offset", 0), limit = Int(p, "limit", 100, 500);
            var o = Obj();
            o["name"] = vs.Name;
            o["headers"] = headers.ToList();
            o["rows"] = data.Skip(offset).Take(limit).Select(r => r.ToList()).ToList();
            o["total"] = (long)data.Count;
            return o;
        }

        /// <summary>Revit has a selection only in the active document.</summary>
        static void MustBeActive(UIApplication app, Document doc)
        {
            if (!Docs.IsActive(app, doc)) throw new InvalidOperationException("\"" + doc.Title + "\" is open but not the active document. Open " + doc.Title + " in Revit to see the selection.");
        }

        static object SelectionGet(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            MustBeActive(app, doc);
            ICollection<ElementId> ids = app.ActiveUIDocument.Selection.GetElementIds();
            return Page(ids.Select(id => doc.GetElement(id)).Where(e => e != null).Select(e =>
            {
                var type = doc.GetElement(e.GetTypeId()) as ElementType;
                return new Dictionary<string, object?> { ["id"] = Id(e.Id), ["category"] = e.Category?.Name, ["family"] = type?.FamilyName, ["type"] = type?.Name ?? e.Name };
            }));
        }

        /// <summary>Revit warnings (Review Warnings), grouped by text, with a few element ids each.</summary>
        static object Warnings(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            IList<FailureMessage> all = doc.GetWarnings();
            var items = all.GroupBy(w => w.GetDescriptionText())
                .Select(g => new Dictionary<string, object?>
                {
                    ["text"] = g.Key,
                    ["count"] = (long)g.Count(),
                    ["elements"] = string.Join(", ", g.SelectMany(w => w.GetFailingElements()).Take(5).Select(id => Id(id).ToString(CultureInfo.InvariantCulture))),
                })
                .OrderByDescending(i => (long)i["count"]!);
            return Page(items, all.Count);
        }

        static object SelectionSet(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            MustBeActive(app, doc);
            var wanted = p.TryGetValue("ids", out object? v) && v is List<object?> list ? list.OfType<long>().ToList() : new List<long>();
            var found = new List<ElementId>();
            var missing = new List<object?>();
            foreach (long id in wanted)
            {
                var eid = new ElementId(id);
                if (doc.GetElement(eid) != null) found.Add(eid);
                else missing.Add(id);
            }
            UIDocument uidoc = app.ActiveUIDocument;
            uidoc.Selection.SetElementIds(found);
            bool zoom = !(p.TryGetValue("zoom", out object? z) && z is bool b && !b);
            if (zoom && found.Count > 0) uidoc.ShowElements(found);
            var o = Obj();
            o["selected"] = (long)found.Count;
            o["missing"] = missing;
            return o;
        }
    }
}
