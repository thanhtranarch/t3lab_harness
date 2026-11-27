using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace T3Lab.AutoCAD.Core.Bridge
{
    /// <summary>
    /// Connects out to T3Lab Harness over the same named pipe as the Revit add-in, for the current
    /// Windows user, and keeps reconnecting while AutoCAD runs. Messages are UTF-8 JSON, each
    /// prefixed by its byte length (32-bit little-endian), the framing of apps/core/src/bridge/framing.ts.
    /// Requests are handed to AutoCAD's main thread by the host (see the plug-in's RequestQueue).
    /// </summary>
    public sealed class PipeClient : IDisposable
    {
        public const int MaxFrame = 16 * 1024 * 1024;
        readonly object writeLock = new object();
        readonly Func<Dictionary<string, object?>> hello;
        readonly Action<long, string, Dictionary<string, object?>> onRequest;
        readonly Thread thread;
        volatile bool stopping;
        Stream? pipe;

        /// <summary>Must match defaultBridgePath() in apps/core/src/bridge/hostBridge.ts.</summary>
        public static string PipeName(string userName)
        {
            string user = Regex.Replace(userName.ToLowerInvariant(), "[^a-z0-9_-]", "_");
            return "t3lab-harness-bridge-" + user;
        }

        public PipeClient(Func<Dictionary<string, object?>> hello, Action<long, string, Dictionary<string, object?>> onRequest)
        {
            this.hello = hello;
            this.onRequest = onRequest;
            thread = new Thread(Run) { IsBackground = true, Name = "T3Lab bridge" };
        }

        public bool Connected => pipe != null;

        public void Start() => thread.Start();

        void Run()
        {
            while (!stopping)
            {
                try
                {
                    using (var p = new NamedPipeClientStream(".", PipeName(Environment.UserName), PipeDirection.InOut))
                    {
                        p.Connect(2000); // throws TimeoutException while the Harness is not running
                        pipe = p;
                        Send(hello());
                        ReadLoop(p, onRequest, () => stopping);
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

        /// <summary>Reads framed requests until the stream ends. Public for the tests.</summary>
        public static void ReadLoop(Stream s, Action<long, string, Dictionary<string, object?>> onRequest, Func<bool> stop)
        {
            var head = new byte[4];
            while (!stop())
            {
                if (!ReadExactly(s, head, 4)) return;
                int len = BitConverter.ToInt32(head, 0);
                if (len < 0 || len > MaxFrame) return;
                var body = new byte[len];
                if (!ReadExactly(s, body, len)) return;
                if (!(Json.Parse(Encoding.UTF8.GetString(body)) is Dictionary<string, object?> msg)) continue;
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

        /// <summary>One frame: length (int32 LE) and UTF-8 JSON.</summary>
        public static byte[] Frame(Dictionary<string, object?> message)
        {
            byte[] body = Encoding.UTF8.GetBytes(Json.Write(message));
            if (body.Length > MaxFrame) throw new InvalidOperationException("Message too large");
            var frame = new byte[4 + body.Length];
            BitConverter.GetBytes(body.Length).CopyTo(frame, 0);
            body.CopyTo(frame, 4);
            return frame;
        }

        /// <summary>Sends one message. Safe from any thread; does nothing while disconnected.</summary>
        public void Send(Dictionary<string, object?> message)
        {
            var p = pipe;
            if (p == null) return;
            byte[] frame = Frame(message);
            lock (writeLock)
            {
                try
                {
                    p.Write(frame, 0, frame.Length);
                    p.Flush();
                }
                catch (IOException)
                {
                    // The read loop notices the broken pipe and reconnects.
                }
                catch (ObjectDisposedException)
                {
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
