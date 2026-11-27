using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// elements.values: what the Harness checks need after a change set is applied (naming rules,
    /// parameters that must be filled). It only reads. For each element of the given categories (or
    /// the given ids): id, category, name, sheet number, UniqueId, the IFC GUID parameter when the
    /// model has one, and the values of the named parameters (instance first, then type) as Revit
    /// shows them. Sheets and views are the categories OST_Sheets and OST_Views; templates and
    /// placeholder sheets are left out.
    /// </summary>
    public static class Inspect
    {
        const int MaxItems = 5000;

        public static object Values(UIApplication app, Document doc, Dictionary<string, object?> p)
        {
            var o = new Dictionary<string, object?>();
            List<Dictionary<string, object?>> items = Query(doc, p, out long total);
            o["items"] = items;
            o["total"] = total;
            return o;
        }

        static List<string> Strings(Dictionary<string, object?> p, string key) =>
            p.TryGetValue(key, out object? v) && v is List<object?> list ? list.OfType<string>().Where(s => s.Length > 0).ToList() : new List<string>();

        /// <summary>The elements a query names, as rows. Used by elements.values and by Apply to a copy.</summary>
        public static List<Dictionary<string, object?>> Query(Document doc, Dictionary<string, object?> p, out long total)
        {
            List<string> categories = Strings(p, "categories");
            List<string> parameters = Strings(p, "parameters");
            var catIds = new HashSet<long>(categories.Select(c => Methods.FindCategory(doc, c).Id.Value));
            IEnumerable<Element> elements;
            if (p.TryGetValue("ids", out object? idv) && idv is List<object?> ids)
            {
                elements = ids.OfType<long>().Distinct()
                    .Select(id => doc.GetElement(new ElementId(id)))
                    .Where(e => e != null && (catIds.Count == 0 || (e.Category != null && catIds.Contains(e.Category.Id.Value))))!;
            }
            else
            {
                if (catIds.Count == 0) throw new InvalidOperationException("categories or ids are required");
                var filter = new ElementMulticategoryFilter(catIds.Select(id => new ElementId(id)).ToList());
                elements = new FilteredElementCollector(doc).WherePasses(filter).WhereElementIsNotElementType();
            }
            var rows = new List<Dictionary<string, object?>>();
            total = 0;
            foreach (Element e in elements)
            {
                if (e is View v && v.IsTemplate) continue;
                if (e is ViewSheet s && s.IsPlaceholder) continue;
                total++;
                if (rows.Count >= MaxItems) continue;
                rows.Add(Row(doc, e, parameters));
            }
            return rows;
        }

        static Dictionary<string, object?> Row(Document doc, Element e, List<string> parameters)
        {
            var values = new Dictionary<string, object?>();
            Element? type = e.GetTypeId() == ElementId.InvalidElementId ? null : doc.GetElement(e.GetTypeId());
            foreach (string name in parameters)
            {
                Parameter? prm = e.LookupParameter(name) ?? type?.LookupParameter(name);
                values[name] = Methods.Value(prm);
            }
            string? ifc = Methods.Value(e.get_Parameter(BuiltInParameter.IFC_GUID));
            var row = new Dictionary<string, object?>
            {
                ["id"] = e.Id.Value,
                ["category"] = e.Category?.Name,
                ["name"] = e.Name,
                ["uniqueId"] = e.UniqueId,
                ["ifcGuid"] = string.IsNullOrEmpty(ifc) ? null : ifc,
                ["values"] = values,
            };
            if (e is ViewSheet sheet) row["number"] = sheet.SheetNumber;
            return row;
        }
    }
}
