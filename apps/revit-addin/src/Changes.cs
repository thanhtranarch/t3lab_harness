using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// Model writes for the Harness change sets (docs/architecture.md 5.8).
    /// changes.preview is a dry run: each operation runs in its own transaction inside a
    /// transaction group that is always rolled back, so the model does not change.
    /// changes.apply runs the operations again in one transaction group and assimilates it,
    /// so all of them are one item in Revit's Undo list. A row whose value is no longer the
    /// dry run's "before" is skipped as a conflict. Revit warnings are recorded and dismissed,
    /// so no dialog stops the request; an error rolls back that row only.
    /// </summary>
    public static class Changes
    {
        sealed class Op
        {
            public int Index;
            public string Kind = "";
            public long ElementId;
            public string Parameter = "";
            public string Field = "";
            public object? Value;
            public bool HasExpected;
            public object? Expected;
        }

        /// <summary>One parameter of one element that an operation reads and writes.</summary>
        sealed class Target
        {
            public Element Element = null!;
            public Parameter Param = null!;
            public Action<object?> Write = _ => { };
        }

        /// <summary>Records warnings and dismisses them; any error rolls back the transaction.</summary>
        sealed class Collector : IFailuresPreprocessor
        {
            public readonly List<string> Warnings = new List<string>();
            public string? Error;

            public FailureProcessingResult PreprocessFailures(FailuresAccessor fa)
            {
                bool error = false;
                foreach (FailureMessageAccessor m in fa.GetFailureMessages())
                {
                    string text = m.GetDescriptionText();
                    if (m.GetSeverity() == FailureSeverity.Warning)
                    {
                        if (!Warnings.Contains(text)) Warnings.Add(text);
                        fa.DeleteWarning(m);
                    }
                    else
                    {
                        error = true;
                        Error ??= text;
                    }
                }
                return error ? FailureProcessingResult.ProceedWithRollBack : FailureProcessingResult.Continue;
            }
        }

        // ---------- requests ----------

        public static object Preview(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            CheckReady(doc);
            List<Op> ops = ReadOps(p);
            var rows = new List<Dictionary<string, object?>>();
            using (var group = new TransactionGroup(doc, "T3Lab dry run"))
            {
                group.Start();
                try
                {
                    foreach (Op op in ops) rows.Add(PreviewOne(doc, op));
                }
                finally
                {
                    group.RollBack();
                }
            }
            var o = new Dictionary<string, object?>();
            o["document"] = new Dictionary<string, object?> { ["title"] = doc.Title, ["path"] = doc.PathName };
            o["rows"] = rows;
            return o;
        }

        public static object Apply(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            // The Harness stops waiting after its timeout. A request that only now gets its
            // turn (Revit was busy) must not change the model behind the user's back.
            if (p.TryGetValue("notAfter", out object? na) && na is long notAfter && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > notAfter)
            {
                throw new InvalidOperationException("Revit was busy for too long, so these changes were not applied. Nothing was changed. Apply again.");
            }
            CheckDocument(doc, p);
            CheckReady(doc);
            List<Op> ops = ReadOps(p);
            string label = p.TryGetValue("label", out object? lv) && lv is string l && l.Length > 0 ? l : "T3Lab changes";
            var rows = new List<Dictionary<string, object?>>();
            int applied = 0;
            using (var group = new TransactionGroup(doc, label))
            {
                group.Start();
                try
                {
                    foreach (Op op in ops)
                    {
                        Dictionary<string, object?> row = ApplyOne(doc, op, label);
                        if ((string?)row["status"] == "applied") applied++;
                        rows.Add(row);
                    }
                }
                catch
                {
                    group.RollBack();
                    throw;
                }
                if (applied > 0) group.Assimilate();
                else group.RollBack();
            }
            var o = new Dictionary<string, object?>();
            o["rows"] = rows;
            o["applied"] = (long)applied;
            o["undoName"] = applied > 0 ? label : null;
            return o;
        }

        // ---------- one operation ----------

        static Dictionary<string, object?> PreviewOne(Document doc, Op op)
        {
            var row = new Dictionary<string, object?> { ["index"] = (long)op.Index, ["elementId"] = op.ElementId, ["ok"] = false };
            Target t;
            try
            {
                t = Resolve(doc, op);
            }
            catch (Exception ex)
            {
                row["error"] = ex.Message;
                return row;
            }
            row["category"] = t.Element.Category?.Name;
            row["elementName"] = ElementName(t.Element);
            row["parameter"] = t.Param.Definition.Name;
            object? beforeRaw = Raw(t.Param);
            row["before"] = Methods.Value(t.Param);
            row["beforeRaw"] = beforeRaw;
            var c = new Collector();
            using (var tx = new Transaction(doc, "T3Lab dry run"))
            {
                Start(tx, c);
                try
                {
                    t.Write(op.Value);
                }
                catch (Exception ex)
                {
                    tx.RollBack();
                    row["error"] = ex.Message;
                    return row;
                }
                if (RawEquals(Raw(t.Param), beforeRaw))
                {
                    tx.RollBack();
                    row["error"] = "It already has this value.";
                    return row;
                }
                if (tx.Commit() != TransactionStatus.Committed)
                {
                    row["error"] = c.Error ?? "Revit did not accept this change.";
                    return row;
                }
            }
            row["after"] = Methods.Value(t.Param);
            row["warnings"] = c.Warnings.Cast<object?>().ToList();
            row["ok"] = true;
            return row;
        }

        static Dictionary<string, object?> ApplyOne(Document doc, Op op, string label)
        {
            var row = new Dictionary<string, object?> { ["index"] = (long)op.Index, ["status"] = "failed" };
            Target t;
            try
            {
                t = Resolve(doc, op);
            }
            catch (Exception ex)
            {
                row["message"] = ex.Message;
                return row;
            }
            if (op.HasExpected && !RawEquals(Raw(t.Param), op.Expected))
            {
                row["status"] = "conflict";
                row["message"] = "The value in the model is now " + Quote(Methods.Value(t.Param)) + ", not the value the dry run saw, so this row was skipped.";
                return row;
            }
            var c = new Collector();
            using (var tx = new Transaction(doc, label))
            {
                Start(tx, c);
                try
                {
                    t.Write(op.Value);
                }
                catch (Exception ex)
                {
                    tx.RollBack();
                    row["message"] = ex.Message;
                    return row;
                }
                if (tx.Commit() != TransactionStatus.Committed)
                {
                    row["message"] = c.Error ?? "Revit did not accept this change.";
                    return row;
                }
            }
            row["status"] = "applied";
            row["after"] = Methods.Value(t.Param);
            row["warnings"] = c.Warnings.Cast<object?>().ToList();
            return row;
        }

        static void Start(Transaction tx, Collector c)
        {
            FailureHandlingOptions fo = tx.GetFailureHandlingOptions();
            fo.SetFailuresPreprocessor(c);
            fo.SetClearAfterRollback(true);
            tx.SetFailureHandlingOptions(fo);
            tx.Start();
        }

        // ---------- checks ----------

        static void CheckReady(Document doc)
        {
            if (doc.IsReadOnly) throw new InvalidOperationException("The document \"" + doc.Title + "\" is read-only in Revit. Nothing was changed.");
            if (doc.IsModifiable) throw new InvalidOperationException("Revit is in the middle of another edit. Finish it, then try again. Nothing was changed.");
        }

        static void CheckDocument(Document doc, Dictionary<string, object?> p)
        {
            if (!(p.TryGetValue("document", out object? dv) && dv is Dictionary<string, object?> d)) return;
            string title = d.TryGetValue("title", out object? tv) && tv is string ts ? ts : "";
            string path = d.TryGetValue("path", out object? pv) && pv is string ps ? ps : "";
            bool same = path.Length > 0 && doc.PathName.Length > 0 ? string.Equals(doc.PathName, path, StringComparison.OrdinalIgnoreCase) : doc.Title == title;
            if (!same) throw new InvalidOperationException("The active document in Revit is \"" + doc.Title + "\", but these changes are for \"" + title + "\". Make it the active document, then apply again. Nothing was changed.");
        }

        // ---------- operations ----------

        static List<Op> ReadOps(Dictionary<string, object?> p)
        {
            if (!(p.TryGetValue("ops", out object? v) && v is List<object?> list)) throw new InvalidOperationException("ops is required");
            var ops = new List<Op>();
            for (int i = 0; i < list.Count; i++)
            {
                if (!(list[i] is Dictionary<string, object?> o)) throw new InvalidOperationException("Operation " + i + " is not an object");
                var op = new Op { Index = i };
                op.Kind = o.TryGetValue("kind", out object? k) && k is string ks ? ks : "";
                op.ElementId = o.TryGetValue("elementId", out object? e) && e is long el ? el : throw new InvalidOperationException("Operation " + i + " has no elementId");
                op.Parameter = o.TryGetValue("parameter", out object? pn) && pn is string pns ? pns : "";
                op.Field = o.TryGetValue("field", out object? f) && f is string fs ? fs : "";
                op.Value = o.TryGetValue("value", out object? val) ? val : null;
                op.HasExpected = o.TryGetValue("expected", out object? ex);
                op.Expected = ex;
                ops.Add(op);
            }
            return ops;
        }

        static Target Resolve(Document doc, Op op)
        {
            Element e = doc.GetElement(new ElementId(op.ElementId)) ?? throw new InvalidOperationException("No element with id " + op.ElementId + ".");
            if (op.Kind == "setParameter") return ParameterTarget(doc, e, op.Parameter);
            if (op.Kind == "rename") return RenameTarget(e, op.Field);
            throw new InvalidOperationException("Unknown operation \"" + op.Kind + "\". Update the T3Lab add-in.");
        }

        static Target ParameterTarget(Document doc, Element e, string name)
        {
            Parameter? prm = e.LookupParameter(name);
            if (prm == null)
            {
                Element? type = doc.GetElement(e.GetTypeId());
                if (type != null && type.LookupParameter(name) != null)
                {
                    throw new InvalidOperationException("\"" + name + "\" is a type parameter. Pass the type id " + type.Id.Value + " to change it; that changes every element of the type.");
                }
                throw new InvalidOperationException("No parameter \"" + name + "\" on this element. Use revit.parameters to see its parameters.");
            }
            if (prm.IsReadOnly) throw new InvalidOperationException("\"" + name + "\" is read-only.");
            return new Target { Element = e, Param = prm, Write = v => SetValue(doc, prm, v) };
        }

        static Target RenameTarget(Element e, string field)
        {
            if (e is ViewSheet sheet)
            {
                if (field == "number") return new Target { Element = e, Param = sheet.get_Parameter(BuiltInParameter.SHEET_NUMBER), Write = v => sheet.SheetNumber = NewName(v) };
                if (field == "name") return new Target { Element = e, Param = sheet.get_Parameter(BuiltInParameter.SHEET_NAME), Write = v => sheet.Name = NewName(v) };
            }
            else if (e is View view)
            {
                if (field == "number") throw new InvalidOperationException("Views have no number. Only sheets have a number.");
                if (field == "name") return new Target { Element = e, Param = view.get_Parameter(BuiltInParameter.VIEW_NAME), Write = v => view.Name = NewName(v) };
            }
            else
            {
                throw new InvalidOperationException("Element " + e.Id.Value + " is not a sheet or a view. Only sheets and views can be renamed.");
            }
            throw new InvalidOperationException("Unknown field \"" + field + "\". Use number or name.");
        }

        static string NewName(object? v)
        {
            string s = (v as string ?? "").Trim();
            if (s.Length == 0) throw new InvalidOperationException("The new name or number is empty.");
            return s;
        }

        /// <summary>
        /// Sets a parameter from a JSON value. Numbers for lengths, areas and other measured
        /// values are in the project's display units and are converted to Revit's internal units.
        /// </summary>
        static void SetValue(Document doc, Parameter prm, object? v)
        {
            string name = prm.Definition.Name;
            bool ok;
            switch (prm.StorageType)
            {
                case StorageType.String:
                    if (v is bool) throw Mismatch(name, "text");
                    ok = prm.Set(v == null ? "" : Convert.ToString(v, CultureInfo.InvariantCulture) ?? "");
                    break;
                case StorageType.Double:
                    if (v is long || v is double)
                    {
                        double d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
                        ForgeTypeId spec = prm.Definition.GetDataType();
                        if (UnitUtils.IsMeasurableSpec(spec) && Units.IsModifiableSpec(spec))
                        {
                            d = UnitUtils.ConvertToInternalUnits(d, doc.GetUnits().GetFormatOptions(spec).GetUnitTypeId());
                        }
                        ok = prm.Set(d);
                    }
                    else if (v is string s)
                    {
                        ok = prm.SetValueString(s);
                        if (!ok) throw new InvalidOperationException("\"" + s + "\" is not a valid value for \"" + name + "\". Give a number in project units, for example 2400 or 2400 mm.");
                    }
                    else throw Mismatch(name, "a number");
                    break;
                case StorageType.Integer:
                    if (prm.Definition.GetDataType() == SpecTypeId.Boolean.YesNo)
                    {
                        ok = prm.Set(YesNo(v, name) ? 1 : 0);
                    }
                    else if (v is long n && n >= int.MinValue && n <= int.MaxValue)
                    {
                        ok = prm.Set((int)n);
                    }
                    else if (v is double dn && Math.Abs(dn - Math.Round(dn)) < 1e-9 && Math.Abs(dn) <= int.MaxValue)
                    {
                        ok = prm.Set((int)Math.Round(dn));
                    }
                    else if (v is string si)
                    {
                        ok = prm.SetValueString(si);
                        if (!ok) throw Mismatch(name, "a whole number");
                    }
                    else throw Mismatch(name, "a whole number");
                    break;
                case StorageType.ElementId:
                    if (!(v is long id)) throw Mismatch(name, "an element id");
                    var eid = new ElementId(id);
                    if (id != -1 && doc.GetElement(eid) == null) throw new InvalidOperationException("No element with id " + id + " for \"" + name + "\".");
                    ok = prm.Set(eid);
                    break;
                default:
                    throw new InvalidOperationException("\"" + name + "\" cannot be set.");
            }
            if (!ok) throw new InvalidOperationException("Revit did not accept the value for \"" + name + "\".");
        }

        static bool YesNo(object? v, string name)
        {
            if (v is bool b) return b;
            if (v is long n && (n == 0 || n == 1)) return n == 1;
            if (v is string s)
            {
                string t = s.Trim().ToLowerInvariant();
                if (t == "yes" || t == "true" || t == "1") return true;
                if (t == "no" || t == "false" || t == "0") return false;
            }
            throw Mismatch(name, "true or false");
        }

        static Exception Mismatch(string name, string expected) => new InvalidOperationException("\"" + name + "\" takes " + expected + ".");

        // ---------- values ----------

        /// <summary>The value as Revit stores it: text, a number in internal units, an integer or an element id.</summary>
        static object? Raw(Parameter p)
        {
            switch (p.StorageType)
            {
                case StorageType.String: return p.AsString();
                case StorageType.Double: return p.AsDouble();
                case StorageType.Integer: return (long)p.AsInteger();
                case StorageType.ElementId: return p.AsElementId().Value;
                default: return null;
            }
        }

        static bool RawEquals(object? a, object? b)
        {
            if (a is string || b is string || a == null || b == null)
            {
                // An empty text and no text are the same value in Revit.
                return string.Equals(a as string ?? (a == null ? "" : null), b as string ?? (b == null ? "" : null), StringComparison.Ordinal);
            }
            double x = Convert.ToDouble(a, CultureInfo.InvariantCulture), y = Convert.ToDouble(b, CultureInfo.InvariantCulture);
            return Math.Abs(x - y) <= 1e-9 * Math.Max(1.0, Math.Abs(x));
        }

        static string ElementName(Element e)
        {
            try
            {
                return e is ViewSheet s ? s.SheetNumber + " - " + s.Name : e.Name;
            }
            catch (Exception)
            {
                return "";
            }
        }

        static string Quote(string? v) => v == null ? "empty" : "\"" + v + "\"";
    }
}
