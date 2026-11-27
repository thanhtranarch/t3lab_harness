using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// Batch runs over closed files (docs/architecture.md 6.7). The Harness drives them one
    /// request at a time through the ExternalEvent queue: inspect a file, open it in the
    /// background, read or dry-run it with the normal methods (by its "batch:N" handle),
    /// then close it, saving only when the user applied changes.
    ///
    /// Safety, also checked here and not only in the Harness: a workshared file is never
    /// opened for writing; it opens detached (worksets kept) for read-only checks, so the
    /// central model is never touched. A file from an older Revit opens only when the user
    /// allowed the upgrade. A file already open in this Revit is not opened again.
    /// </summary>
    public static class Batch
    {
        static readonly Dictionary<string, Document> Open = new Dictionary<string, Document>();
        static int next = 1;
        /// <summary>The file being opened right now: its DocumentOpened event must not list it.</summary>
        static string? opening;

        public static Document? Find(string handle) => Open.TryGetValue(handle, out Document? d) && d.IsValidObject ? d : null;

        /// <summary>A copy that "Apply to a copy" has open for one request (Changes.ApplyToCopy).</summary>
        static Document? transient;

        public static bool IsBackground(Document doc)
        {
            if (opening != null && doc.PathName.Length > 0 && string.Equals(doc.PathName, opening, StringComparison.OrdinalIgnoreCase)) return true;
            if (transient != null && transient.IsValidObject && transient.Equals(doc)) return true;
            foreach (Document d in Open.Values) if (d.IsValidObject && d.Equals(doc)) return true;
            return false;
        }

        /// <summary>
        /// Opens a file in the background for the rest of one request; the caller closes it and then
        /// calls EndTransient. Warnings while opening are dismissed; the document is never listed.
        /// </summary>
        public static Document OpenTransient(UIApplication app, string path, OpenOptions options)
        {
            ModelPath model = ModelPathUtils.ConvertUserVisiblePathToModelPath(path);
            opening = path;
            app.Application.FailuresProcessing += DismissWarnings;
            try
            {
                transient = app.Application.OpenDocumentFile(model, options);
                return transient;
            }
            finally
            {
                app.Application.FailuresProcessing -= DismissWarnings;
                opening = null;
            }
        }

        public static void EndTransient() => transient = null;

        static string PathOf(Dictionary<string, object?> p)
        {
            string path = p.TryGetValue("path", out object? v) && v is string s && s.Length > 0 ? s : throw new InvalidOperationException("path is required");
            if (!File.Exists(path)) throw new InvalidOperationException("No file at " + path + ".");
            return path;
        }

        static bool Flag(Dictionary<string, object?> p, string key) => p.TryGetValue(key, out object? v) && v is bool b && b;

        /// <summary>What the file is, read from its header without opening it.</summary>
        public static object Inspect(UIApplication app, Dictionary<string, object?> p)
        {
            string path = PathOf(p);
            BasicFileInfo info = BasicFileInfo.Extract(path);
            return new Dictionary<string, object?>
            {
                ["format"] = info.Format,
                ["workshared"] = info.IsWorkshared,
                ["central"] = info.IsCentral,
                ["currentVersion"] = info.IsSavedInCurrentVersion,
                ["laterVersion"] = info.IsSavedInLaterVersion,
            };
        }

        public static object OpenFile(UIApplication app, Dictionary<string, object?> p)
        {
            string path = PathOf(p);
            foreach (Document d in app.Application.Documents)
            {
                if (d.IsValidObject && d.PathName.Length > 0 && string.Equals(d.PathName, path, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(Path.GetFileName(path) + " is open in Revit. Close it there first, or use the chat tools on the open document.");
                }
            }
            BasicFileInfo info = BasicFileInfo.Extract(path);
            bool forWrite = Flag(p, "forWrite");
            if (info.IsSavedInLaterVersion) throw new InvalidOperationException("Saved in a newer Revit (" + info.Format + "). It cannot be opened here.");
            if (!info.IsSavedInCurrentVersion && !Flag(p, "allowUpgrade")) throw new InvalidOperationException("Saved in Revit " + info.Format + ". Opening it would upgrade it, and the upgrade was not allowed.");
            if (forWrite && info.IsWorkshared) throw new InvalidOperationException("Batch writes never open a workshared model.");

            var options = new OpenOptions { Audit = false };
            if (info.IsWorkshared)
            {
                options.DetachFromCentralOption = DetachFromCentralOption.DetachAndPreserveWorksets;
                options.SetOpenWorksetsConfiguration(new WorksetConfiguration(WorksetConfigurationOption.OpenAllWorksets));
            }
            ModelPath model = ModelPathUtils.ConvertUserVisiblePathToModelPath(path);
            Document doc;
            opening = path;
            app.Application.FailuresProcessing += DismissWarnings;
            try
            {
                doc = app.Application.OpenDocumentFile(model, options);
            }
            finally
            {
                app.Application.FailuresProcessing -= DismissWarnings;
                opening = null;
            }
            // The Harness gave up waiting: do not leave the file open behind its back.
            if (p.TryGetValue("notAfter", out object? na) && na is long notAfter && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > notAfter)
            {
                doc.Close(false);
                throw new InvalidOperationException("Opening took longer than the time limit, so the file was closed again.");
            }
            string handle = "batch:" + next++;
            Open[handle] = doc;
            return new Dictionary<string, object?> { ["handle"] = handle, ["title"] = doc.Title };
        }

        /// <summary>Warnings while a file opens (missing links, duplicates…) do not stop the batch.</summary>
        static void DismissWarnings(object? sender, FailuresProcessingEventArgs e)
        {
            FailuresAccessor fa = e.GetFailuresAccessor();
            foreach (FailureMessageAccessor m in fa.GetFailureMessages())
            {
                if (m.GetSeverity() == FailureSeverity.Warning) fa.DeleteWarning(m);
            }
        }

        public static object Close(UIApplication app, Dictionary<string, object?> p)
        {
            string handle = p.TryGetValue("handle", out object? h) && h is string hs ? hs : throw new InvalidOperationException("handle is required");
            Document doc = Find(handle) ?? throw new InvalidOperationException("No batch document " + handle + ".");
            string save = p.TryGetValue("save", out object? sv) && sv is string ss ? ss : "none";
            var o = new Dictionary<string, object?>();
            try
            {
                if (save == "copy" || save == "inPlace")
                {
                    if (doc.IsWorkshared) throw new InvalidOperationException("A workshared model is never saved by a batch.");
                    if (save == "copy")
                    {
                        string to = p.TryGetValue("path", out object? tv) && tv is string ts && ts.Length > 0 ? ts : throw new InvalidOperationException("path is required to save a copy");
                        if (File.Exists(to)) throw new InvalidOperationException(to + " already exists. Nothing was overwritten.");
                        Directory.CreateDirectory(Path.GetDirectoryName(to) ?? ".");
                        doc.SaveAs(to, new SaveAsOptions { OverwriteExistingFile = false, MaximumBackups = 1 });
                        o["savedTo"] = to;
                    }
                    else
                    {
                        doc.Save();
                        o["savedTo"] = doc.PathName;
                    }
                }
            }
            finally
            {
                Open.Remove(handle);
                if (doc.IsValidObject) doc.Close(false);
            }
            return o;
        }

        /// <summary>Closes every batch document without saving (end of a run, or after a time-out).</summary>
        public static object CloseAll(UIApplication app, Dictionary<string, object?> p)
        {
            long n = 0;
            foreach (string handle in Open.Keys.ToList())
            {
                Document d = Open[handle];
                Open.Remove(handle);
                try
                {
                    if (d.IsValidObject) d.Close(false);
                    n++;
                }
                catch (Exception)
                {
                    // already closed
                }
            }
            return new Dictionary<string, object?> { ["closed"] = n };
        }
    }
}
