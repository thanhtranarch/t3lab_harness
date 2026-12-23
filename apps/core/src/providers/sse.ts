/**
 * Minimal Server-Sent Events parser for fetch() response bodies.
 * Yields the `data` field of each event; joins multi-line data with "\n".
 */
export async function* parseSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  // fetch does not always end the body on an abort: Node may have garbage-collected its link to the
  // signal while the stream was quiet, and read() then waits forever. So the reader listens itself
  // (a signal with a listener is also kept alive).
  const stop = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) {
        if (signal?.aborted) return; // stopped: what is left in the buffer is a cut event
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const raw = buffer.slice(0, sep);
        buffer = buffer.slice(buffer[sep] === "\r" ? sep + 4 : sep + 2);
        const data = raw
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data) yield data;
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith("data:")) yield tail.slice(5).trim();
  } finally {
    signal?.removeEventListener("abort", stop);
    reader.releaseLock();
  }
}
