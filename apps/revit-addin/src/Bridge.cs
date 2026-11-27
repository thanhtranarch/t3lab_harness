using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace T3Lab.Revit
{
    /// <summary>
    /// Connects out to T3Lab Harness over a named pipe for the current Windows user and keeps
    /// reconnecting while Revit runs. Messages are UTF-8 JSON, each prefixed by its byte length
    /// (32-bit little-endian), the same framing as apps/core/src/bridge/framing.ts.
    /// Requests are handed to the UI thread through <see cref="RequestHandler"/>.
    /// </summary>
    public sealed class Bridge : IDisposable
    {
        const int MaxFrame = 16 * 1024 * 1024;
        readonly object writeLock = new object();
        readonly Func<Dictionary<string, object?>> hello;
        readonly Action<long, string, Dictionary<string, object?>> onRequest;
        readonly Thread thread;
        volatile bool stopping;
        NamedPipeClientStream? pipe;

        /// <summary>Must match defaultBridgePath() in apps/core/src/bridge/hostBridge.ts.</summary>
        public static string PipeName()
        {
            string user = Regex.Replace(Environment.UserName.ToLowerInvariant(), "[^a-z0-9_-]", "_");
            return "t3lab-harness-bridge-" + user;
        }

        public Bridge(Func<Dictionary<string, object?>> hello, Action<long, string, Dictionary<string, object?>> onRequest)
        {
            this.hello = hello;
            this.onRequest = onRequest;
            thread = new Thread(Run) { IsBackground = true, Name = "T3Lab bridge" };
        }

        public bool Connected => pipe != null && pipe.IsConnected;

        public void Start() => thread.Start();

        void Run()
        {
            while (!stopping)
            {
                try
                {
                    using (var p = new NamedPipeClientStream(".", PipeName(), PipeDirection.InOut))
                    {
                        p.Connect(2000); // throws TimeoutException while the Harness is not running
                        pipe = p;
                        Send(hello());
                        ReadLoop(p);
                    }
                }
                catch (Exception) when (!stopping)
                {
                    // Harness not running, closed or restarted: try again soon.
                }
                finally
                {
                    pipe = null;
                }
                for (int i = 0; i < 30 && !stopping; i++) Thread.Sleep(100);
            }
        }

        void ReadLoop(Stream s)
        {
            var head = new byte[4];
            while (!stopping)
            {
                if (!ReadExactly(s, head, 4)) return;
                int len = BitConverter.ToInt32(head, 0);
                if (len < 0 || len > MaxFrame) return;
                var body = new byte[len];
                if (!ReadExactly(s, body, len)) return;
                if (Json.Parse(Encoding.UTF8.GetString(body)) is not Dictionary<string, object?> msg) continue;
                if (msg.TryGetValue("id", out object? id) && id is long reqId && msg.TryGetValue("method", out object? m) && m is string method)
                {
                    var prms = msg.TryGetValue("params", out object? p) && p is Dictionary<string, object?> d ? d : new Dictionary<string, object?>();
                    onRequest(reqId, method, prms);
                }
            }
        }

        static bool ReadExactly(Stream s, byte[] buf, int count)
        {
            int read = 0;
            while (read < count)
            {
                int n = s.Read(buf, read, count - read);
                if (n <= 0) return false;
                read += n;
            }
            return true;
        }

        /// <summary>Sends one message. Safe to call from any thread; does nothing while disconnected.</summary>
        public void Send(Dictionary<string, object?> message)
        {
            var p = pipe;
            if (p == null || !p.IsConnected) return;
            byte[] body = Encoding.UTF8.GetBytes(Json.Write(message));
            byte[] head = BitConverter.GetBytes(body.Length);
            lock (writeLock)
            {
                try
                {
                    p.Write(head, 0, 4);
                    p.Write(body, 0, body.Length);
                    p.Flush();
                }
                catch (IOException)
                {
                    // The read loop notices the broken pipe and reconnects.
                }
            }
        }

        public void Dispose()
        {
            stopping = true;
            try { pipe?.Dispose(); } catch (Exception) { }
        }
    }
}
