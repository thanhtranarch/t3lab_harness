using System;
using System.Collections.Generic;
using System.Diagnostics;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;

namespace T3Lab.Revit
{
    /// <summary>
    /// Starts with Revit, connects to T3Lab Harness and answers its requests. It adds no
    /// ribbon and changes the model only when the user applies a change set in the Harness.
    /// It tells the Harness which documents are open (linked models and the batch run's
    /// background documents left out) on connect and whenever one opens, closes, is saved
    /// under a new name or becomes active.
    /// </summary>
    public sealed class App : IExternalApplication
    {
        public const string AddinVersion = "0.2.0";
        Bridge? bridge;
        string revitVersion = "";
        Document? activeDocument;
        Autodesk.Revit.ApplicationServices.Application? revitApp;
        /// <summary>The list as last sent. Built on Revit's UI thread; the pipe thread only reads it.</summary>
        volatile List<object?> documents = new List<object?>();

        public Result OnStartup(UIControlledApplication application)
        {
            revitVersion = application.ControlledApplication.VersionNumber;
            var handler = new RequestHandler();
            var ev = ExternalEvent.Create(handler);
            bridge = new Bridge(Hello, handler.Enqueue);
            handler.Attach(ev, bridge, OnRequestsDone);
            application.ViewActivated += OnViewActivated;
            application.ControlledApplication.DocumentOpened += OnDocumentOpened;
            application.ControlledApplication.DocumentCreated += OnDocumentCreated;
            application.ControlledApplication.DocumentClosed += OnDocumentClosed;
            application.ControlledApplication.DocumentSavedAs += OnDocumentSavedAs;
            bridge.Start();
            return Result.Succeeded;
        }

        public Result OnShutdown(UIControlledApplication application)
        {
            application.ViewActivated -= OnViewActivated;
            application.ControlledApplication.DocumentOpened -= OnDocumentOpened;
            application.ControlledApplication.DocumentCreated -= OnDocumentCreated;
            application.ControlledApplication.DocumentClosed -= OnDocumentClosed;
            application.ControlledApplication.DocumentSavedAs -= OnDocumentSavedAs;
            bridge?.Dispose();
            return Result.Succeeded;
        }

        /// <summary>Called on the pipe thread: uses only the cached list, never the Revit API.</summary>
        Dictionary<string, object?> Hello()
        {
            var docs = documents;
            object? active = null;
            foreach (object? d in docs)
            {
                if (d is Dictionary<string, object?> o && o.TryGetValue("active", out object? a) && a is bool b && b) active = new Dictionary<string, object?> { ["title"] = o["title"], ["path"] = o["path"] };
            }
            return new Dictionary<string, object?>
            {
                ["type"] = "hello",
                ["app"] = "Revit",
                ["version"] = revitVersion,
                ["pid"] = (long)Process.GetCurrentProcess().Id,
                ["addinVersion"] = AddinVersion,
                ["document"] = active,
                ["documents"] = docs,
            };
        }

        /// <summary>Every open document of this Revit, without linked models and batch documents. UI thread only.</summary>
        public static List<object?> DocumentList(Autodesk.Revit.ApplicationServices.Application? app, Document? active)
        {
            var list = new List<object?>();
            if (app == null) return list;
            foreach (Document d in app.Documents)
            {
                if (!d.IsValidObject || d.IsLinked || Batch.IsBackground(d)) continue;
                list.Add(new Dictionary<string, object?>
                {
                    ["title"] = d.Title,
                    ["path"] = d.PathName,
                    ["workshared"] = d.IsWorkshared,
                    ["readOnly"] = d.IsReadOnly,
                    ["family"] = d.IsFamilyDocument,
                    ["active"] = active != null && active.IsValidObject && d.Equals(active),
                });
            }
            return list;
        }

        void Refresh()
        {
            if (activeDocument != null && !activeDocument.IsValidObject) activeDocument = null;
            var next = DocumentList(revitApp, activeDocument);
            if (Json.Write(next) == Json.Write(documents)) return;
            documents = next;
            bridge?.Send(new Dictionary<string, object?> { ["type"] = "documents", ["documents"] = next });
        }

        void OnViewActivated(object? sender, ViewActivatedEventArgs e)
        {
            revitApp ??= e.Document.Application;
            activeDocument = e.Document;
            Refresh();
        }

        void OnDocumentOpened(object? sender, DocumentOpenedEventArgs e)
        {
            if (e.Document == null) return;
            revitApp ??= e.Document.Application;
            if (!Batch.IsBackground(e.Document) && !e.Document.IsLinked) activeDocument ??= e.Document;
            Refresh();
        }

        void OnDocumentCreated(object? sender, DocumentCreatedEventArgs e)
        {
            if (e.Document == null) return;
            revitApp ??= e.Document.Application;
            Refresh();
        }

        void OnDocumentClosed(object? sender, DocumentClosedEventArgs e) => Refresh();

        void OnDocumentSavedAs(object? sender, DocumentSavedAsEventArgs e) => Refresh();

        /// <summary>After the requests of one ExternalEvent: the active document and the list may have changed.</summary>
        void OnRequestsDone(UIApplication app)
        {
            revitApp ??= app.Application;
            Document? active = app.ActiveUIDocument?.Document;
            if (active != null) activeDocument = active;
            Refresh();
        }
    }
}
