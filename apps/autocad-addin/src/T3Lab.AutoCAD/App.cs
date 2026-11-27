using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.Runtime;
using T3Lab.AutoCAD.Core;
using T3Lab.AutoCAD.Core.Bridge;
using AcApp = Autodesk.AutoCAD.ApplicationServices.Application;

[assembly: ExtensionApplication(typeof(T3Lab.AutoCAD.App))]

namespace T3Lab.AutoCAD
{
    /// <summary>
    /// Loads with AutoCAD (PackageContents.xml, LoadOnAutoCADStartup), connects to T3Lab Harness over
    /// the named pipe and answers its requests. It adds no command or ribbon and changes a drawing
    /// only when the user applies a change set in the Harness.
    ///
    /// Threading: the AutoCAD API may only be used on AutoCAD's main thread. The pipe thread queues
    /// a request and posts a "drain" to the main thread's SynchronizationContext (captured at
    /// Initialize); Application.Idle drains too, as a fallback. Requests wait while a command or a
    /// modal dialog is active, and the Harness reports "AutoCAD is busy" after its timeout.
    /// </summary>
    public sealed class App : IExtensionApplication
    {
        readonly ConcurrentQueue<(long Id, string Method, Dictionary<string, object?> Params)> queue = new ConcurrentQueue<(long, string, Dictionary<string, object?>)>();
        PipeClient? client;
        System.Threading.SynchronizationContext? main;
        AcadHost? host;
        string year = "";
        int draining;
        /// <summary>The drawing list as last sent. Built on the main thread; the pipe thread only reads it.</summary>
        volatile List<DrawingInfo> drawings = new List<DrawingInfo>();

        public void Initialize()
        {
            var v = AcApp.Version;
            year = Hello.YearOf(v.Major, v.Minor);
            main = System.Threading.SynchronizationContext.Current;
            host = new AcadHost();
            var dm = AcApp.DocumentManager;
            dm.DocumentCreated += OnDocumentsChanged;
            dm.DocumentDestroyed += OnDocumentDestroyed;
            dm.DocumentActivated += OnDocumentsChanged;
            AcApp.Idle += OnIdle;
            Refresh();
            client = new PipeClient(() => Hello.Message(year, Process.GetCurrentProcess().Id, drawings), Enqueue);
            client.Start();
        }

        public void Terminate()
        {
            AcApp.Idle -= OnIdle;
            client?.Dispose();
        }

        /// <summary>Called on the pipe thread.</summary>
        void Enqueue(long id, string method, Dictionary<string, object?> prms)
        {
            queue.Enqueue((id, method, prms));
            main?.Post(_ => Drain(), null);
        }

        void OnIdle(object? sender, EventArgs e) => Drain();

        /// <summary>Main thread only.</summary>
        void Drain()
        {
            if (queue.IsEmpty || Interlocked.Exchange(ref draining, 1) == 1) return;
            try
            {
                while (queue.TryDequeue(out var req))
                {
                    Dictionary<string, object?> reply;
                    try
                    {
                        object? result = Dispatcher.Dispatch(host!, req.Method, req.Params, () => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                        reply = Hello.Reply(req.Id, result);
                    }
                    catch (System.Exception ex)
                    {
                        reply = Hello.Error(req.Id, ex.Message);
                    }
                    client?.Send(reply);
                }
                Refresh();
            }
            finally
            {
                Interlocked.Exchange(ref draining, 0);
            }
        }

        void OnDocumentsChanged(object? sender, DocumentCollectionEventArgs e) => Refresh();

        void OnDocumentDestroyed(object? sender, DocumentDestroyedEventArgs e) => Refresh();

        /// <summary>Sends the drawing list when it changed. Main thread only.</summary>
        void Refresh()
        {
            var next = AcadHost.OpenDrawings();
            if (Core.Bridge.Json.Write(Hello.Documents(next)) == Core.Bridge.Json.Write(Hello.Documents(drawings))) return;
            drawings = next;
            client?.Send(Hello.Documents(next));
        }
    }
}
