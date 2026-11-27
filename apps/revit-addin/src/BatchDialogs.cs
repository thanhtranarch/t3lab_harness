using System;
using System.Collections.Generic;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;

namespace T3Lab.Revit
{
    /// <summary>
    /// Answers Revit dialogs and failure messages while a batch file opens, runs or saves
    /// (docs/architecture.md 6.7, the owner's decision of 2026-11-27). Hooked only for the length of
    /// one batch request (Watch ... Dispose), never for the user's own work in Revit.
    ///
    /// The answers are the safe, non-destructive ones (the same rules as batchDialogAnswer in
    /// packages/protocol/src/revit.ts):
    /// - TaskDialog_Unresolved_References (links or references that cannot be found): the second
    ///   command link, "Ignore and continue opening the project", so they are not loaded;
    /// - warnings (failure messages of severity Warning): dismissed with FailuresAccessor.DeleteWarning;
    /// - errors, including those whose resolution would delete elements: never resolved; the
    ///   transaction is rolled back (ProceedWithRollBack) and the file fails;
    /// - any other dialog: cancelled, and the file fails with the dialog id and text.
    /// An older file is not opened unless the user ticked "Allow upgrade" (Batch.OpenFile), so the
    /// upgrade question never needs an answer here.
    ///
    /// API (Revit API reference, help.autodesk.com / revitapidocs.com):
    /// UIApplication.DialogBoxShowing; DialogBoxShowingEventArgs.DialogId and OverrideResult ("custom
    /// button IDs start at 1001 for the left-most or top-most button" of a task dialog, so
    /// TaskDialogResult.CommandLink2 is the second link); TaskDialogShowingEventArgs.Message;
    /// MessageBoxShowingEventArgs.Message; Application.FailuresProcessing; FailuresAccessor.DeleteWarning;
    /// FailureMessageAccessor.HasResolutionOfType(FailureResolutionType.DeleteElements);
    /// FailuresProcessingEventArgs.SetProcessingResult(FailureProcessingResult.ProceedWithRollBack).
    /// </summary>
    public static class BatchDialogs
    {
        /// <summary>The log per file path (lower case), handed over by batch.dialogs.</summary>
        static readonly Dictionary<string, List<Dictionary<string, object?>>> Logs = new Dictionary<string, List<Dictionary<string, object?>>>();
        const int MaxPerFile = 200;
        const int MaxText = 500;

        static string? path;
        static string stage = "open";

        sealed class Scope : IDisposable
        {
            readonly UIApplication app;
            readonly string? prevPath;
            readonly string prevStage;
            readonly bool hooked;

            public Scope(UIApplication app, string file, string st)
            {
                this.app = app;
                prevPath = path;
                prevStage = stage;
                hooked = path == null;
                path = file;
                stage = st;
                if (hooked)
                {
                    app.DialogBoxShowing += OnDialog;
                    app.Application.FailuresProcessing += OnFailures;
                }
            }

            public void Dispose()
            {
                if (hooked)
                {
                    app.DialogBoxShowing -= OnDialog;
                    app.Application.FailuresProcessing -= OnFailures;
                }
                path = prevPath;
                stage = prevStage;
            }
        }

        /// <summary>Answers dialogs for this file until the returned scope is disposed. stage: open, run or save.</summary>
        public static IDisposable Watch(UIApplication app, string file, string st) => new Scope(app, file, st);

        static void Log(string id, string kind, string text, string answer, string outcome)
        {
            if (path == null) return;
            string key = path.ToLowerInvariant();
            if (!Logs.TryGetValue(key, out var list)) Logs[key] = list = new List<Dictionary<string, object?>>();
            if (list.Count >= MaxPerFile) return;
            list.Add(new Dictionary<string, object?>
            {
                ["id"] = id.Length > 0 ? id : "(no id)",
                ["kind"] = kind,
                ["text"] = text.Length > MaxText ? text.Substring(0, MaxText) : text,
                ["answer"] = answer,
                ["outcome"] = outcome,
                ["stage"] = stage,
            });
        }

        static void OnDialog(object? sender, DialogBoxShowingEventArgs e)
        {
            string id = e.DialogId ?? "";
            if (e is TaskDialogShowingEventArgs t)
            {
                if (id == "TaskDialog_Unresolved_References")
                {
                    // "Open Manage Links to correct the problem" is the first link; the second ignores them.
                    e.OverrideResult((int)TaskDialogResult.CommandLink2);
                    Log(id, "dialog", t.Message ?? "", "Ignore and continue opening the project", "continued");
                    return;
                }
                e.OverrideResult((int)TaskDialogResult.Cancel);
                Log(id, "dialog", t.Message ?? "", "Cancelled: an unknown dialog. This file failed.", "cancelled");
                return;
            }
            string text = e is MessageBoxShowingEventArgs m ? m.Message ?? "" : "";
            // IDCANCEL (2): a plain dialog box is dismissed by any non-zero value.
            e.OverrideResult(2);
            Log(id, "dialog", text, "Cancelled: an unknown dialog. This file failed.", "cancelled");
        }

        static void OnFailures(object? sender, FailuresProcessingEventArgs e)
        {
            FailuresAccessor fa = e.GetFailuresAccessor();
            bool rollBack = false;
            foreach (FailureMessageAccessor m in fa.GetFailureMessages())
            {
                string id = m.GetFailureDefinitionId().Guid.ToString();
                string text = m.GetDescriptionText();
                if (m.GetSeverity() == FailureSeverity.Warning)
                {
                    fa.DeleteWarning(m);
                    Log(id, "failure", text, "Dismissed (warning)", "dismissed");
                    continue;
                }
                rollBack = true;
                bool deletes = m.HasResolutionOfType(FailureResolutionType.DeleteElements);
                Log(id, "failure", text, deletes ? "Cancelled: Revit offered to delete elements. Nothing was deleted; this file failed." : "Cancelled: an error. The change was rolled back; this file failed.", "cancelled");
            }
            if (!rollBack) return;
            FailureHandlingOptions o = fa.GetFailureHandlingOptions();
            o.SetClearAfterRollback(true);
            fa.SetFailureHandlingOptions(o);
            e.SetProcessingResult(FailureProcessingResult.ProceedWithRollBack);
        }

        /// <summary>batch.dialogs { path }: the log of a file since the last call, then cleared.</summary>
        public static object Drain(UIApplication app, Dictionary<string, object?> p)
        {
            string file = p.TryGetValue("path", out object? v) && v is string s && s.Length > 0 ? s : throw new InvalidOperationException("path is required");
            string key = file.ToLowerInvariant();
            Logs.TryGetValue(key, out var list);
            Logs.Remove(key);
            return new Dictionary<string, object?> { ["dialogs"] = list ?? new List<Dictionary<string, object?>>() };
        }
    }
}
