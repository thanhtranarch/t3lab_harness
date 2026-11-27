using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// Which document a request works on. A request may name one in "document": a batch
    /// handle ("batch:3"), a path, a file name or a title of any document open in this Revit.
    /// Without it, the active document, as before.
    /// </summary>
    public static class Docs
    {
        public static Document Resolve(UIApplication app, Dictionary<string, object?> p)
        {
            string? name = null;
            string? path = null;
            if (p.TryGetValue("document", out object? v))
            {
                if (v is string s && s.Length > 0) name = s;
                else if (v is Dictionary<string, object?> d)
                {
                    // Older Harness: { title, path }.
                    path = d.TryGetValue("path", out object? pv) && pv is string ps && ps.Length > 0 ? ps : null;
                    name = path ?? (d.TryGetValue("title", out object? tv) && tv is string ts && ts.Length > 0 ? ts : null);
                }
            }
            if (name == null) return app.ActiveUIDocument?.Document ?? throw new InvalidOperationException("No document is open in Revit.");
            Document? bg = Batch.Find(name);
            if (bg != null) return bg;
            var all = new List<Document>();
            foreach (Document d in app.Application.Documents)
            {
                if (d.IsValidObject && !Batch.IsBackground(d)) all.Add(d);
            }
            Document? hit = all.FirstOrDefault(d => d.PathName.Length > 0 && SamePath(d.PathName, name))
                ?? all.FirstOrDefault(d => d.Title == name)
                ?? all.FirstOrDefault(d => d.PathName.Length > 0 && string.Equals(Path.GetFileName(d.PathName), name, StringComparison.OrdinalIgnoreCase))
                ?? all.FirstOrDefault(d => string.Equals(d.Title, name, StringComparison.OrdinalIgnoreCase));
            if (hit != null) return hit;
            string open = string.Join(", ", all.Where(d => !d.IsLinked).Select(d => d.Title));
            throw new InvalidOperationException("The document \"" + name + "\" is not open in this Revit window." + (open.Length > 0 ? " Open documents: " + open + "." : "") + " Nothing was changed.");
        }

        static bool SamePath(string a, string b) =>
            string.Equals(a.Replace('/', '\\'), b.Replace('/', '\\'), StringComparison.OrdinalIgnoreCase);

        public static bool IsActive(UIApplication app, Document doc)
        {
            Document? active = app.ActiveUIDocument?.Document;
            return active != null && active.Equals(doc);
        }

        /// <summary>
        /// Model writes go only to an open project document that can be changed: not a linked
        /// model, not read-only, and not a family unless the request says it is safe for families.
        /// </summary>
        public static void CheckWritable(Document doc, Dictionary<string, object?> p)
        {
            if (doc.IsLinked) throw new InvalidOperationException("\"" + doc.Title + "\" is a linked model. Open it on its own in Revit to change it. Nothing was changed.");
            if (doc.IsReadOnly) throw new InvalidOperationException("The document \"" + doc.Title + "\" is read-only in Revit. Nothing was changed.");
            bool familySafe = p.TryGetValue("familySafe", out object? f) && f is bool b && b;
            if (doc.IsFamilyDocument && !familySafe) throw new InvalidOperationException("\"" + doc.Title + "\" is a family document. These changes are for project documents. Nothing was changed.");
        }
    }
}
