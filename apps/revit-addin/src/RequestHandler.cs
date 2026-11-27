using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using Autodesk.Revit.UI;

namespace T3Lab.Revit
{
    /// <summary>
    /// The Revit API may only be used on Revit's UI thread in a valid API context.
    /// The pipe thread queues requests and raises an ExternalEvent; Revit then calls
    /// Execute on the UI thread when it is idle. While a dialog or command is open,
    /// requests wait and the Harness reports "Revit is busy" after its timeout.
    /// </summary>
    public sealed class RequestHandler : IExternalEventHandler
    {
        readonly ConcurrentQueue<(long Id, string Method, Dictionary<string, object?> Params)> queue = new ConcurrentQueue<(long, string, Dictionary<string, object?>)>();
        ExternalEvent? externalEvent;
        Bridge? bridge;

        public void Attach(ExternalEvent ev, Bridge b)
        {
            externalEvent = ev;
            bridge = b;
        }

        /// <summary>Called on the pipe thread.</summary>
        public void Enqueue(long id, string method, Dictionary<string, object?> prms)
        {
            queue.Enqueue((id, method, prms));
            externalEvent?.Raise();
        }

        public void Execute(UIApplication app)
        {
            while (queue.TryDequeue(out var req))
            {
                Dictionary<string, object?> reply;
                try
                {
                    reply = new Dictionary<string, object?> { ["id"] = req.Id, ["result"] = Methods.Dispatch(app, req.Method, req.Params) };
                }
                catch (Exception ex)
                {
                    reply = new Dictionary<string, object?> { ["id"] = req.Id, ["error"] = new Dictionary<string, object?> { ["message"] = ex.Message } };
                }
                bridge?.Send(reply);
            }
        }

        public string GetName() => "T3Lab Harness requests";
    }
}
