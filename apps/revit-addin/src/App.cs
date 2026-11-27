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
    /// </summary>
    public sealed class App : IExternalApplication
    {
        public const string AddinVersion = "0.1.0";
        Bridge? bridge;
        string revitVersion = "";
        Document? activeDocument;

        public Result OnStartup(UIControlledApplication application)
        {
            revitVersion = application.ControlledApplication.VersionNumber;
            var handler = new RequestHandler();
            var ev = ExternalEvent.Create(handler);
            bridge = new Bridge(Hello, handler.Enqueue);
            handler.Attach(ev, bridge);
            application.ViewActivated += OnViewActivated;
            application.ControlledApplication.DocumentOpened += OnDocumentOpened;
            application.ControlledApplication.DocumentClosed += OnDocumentClosed;
            bridge.Start();
            return Result.Succeeded;
        }

        public Result OnShutdown(UIControlledApplication application)
        {
            application.ViewActivated -= OnViewActivated;
            application.ControlledApplication.DocumentOpened -= OnDocumentOpened;
            application.ControlledApplication.DocumentClosed -= OnDocumentClosed;
            bridge?.Dispose();
            return Result.Succeeded;
        }

        Dictionary<string, object?> Hello() => new Dictionary<string, object?>
        {
            ["type"] = "hello",
            ["app"] = "Revit",
            ["version"] = revitVersion,
            ["pid"] = (long)Process.GetCurrentProcess().Id,
            ["addinVersion"] = AddinVersion,
            ["document"] = DocInfo(activeDocument),
        };

        static Dictionary<string, object?>? DocInfo(Document? doc)
        {
            if (doc == null || !doc.IsValidObject) return null;
            return new Dictionary<string, object?> { ["title"] = doc.Title, ["path"] = doc.PathName };
        }

        void SendDocument(Document? doc)
        {
            activeDocument = doc;
            bridge?.Send(new Dictionary<string, object?> { ["type"] = "document", ["document"] = DocInfo(doc) });
        }

        void OnViewActivated(object? sender, ViewActivatedEventArgs e)
        {
            if (!ReferenceEquals(e.Document, activeDocument)) SendDocument(e.Document);
        }

        void OnDocumentOpened(object? sender, DocumentOpenedEventArgs e) => SendDocument(e.Document);

        void OnDocumentClosed(object? sender, DocumentClosedEventArgs e)
        {
            if (activeDocument != null && !activeDocument.IsValidObject) SendDocument(null);
        }
    }
}
