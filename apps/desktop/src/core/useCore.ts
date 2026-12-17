import { createContext, useContext, useEffect, useState } from "react";
import { CoreClient, resolveEndpoint, setWebClient, usingWebEndpoint, type ConnectionState } from "./client";
import { setCoreKeychain } from "./secrets";
import { describeError, logToShell } from "./shell";

export const CoreContext = createContext<CoreClient | null>(null);

/** The conversation on screen, if any, and its setter. */
export const OpenChatContext = createContext<[string | undefined, (id: string | undefined) => void]>([undefined, () => {}]);
export const useOpenChat = () => useContext(OpenChatContext);

export function useCore(): CoreClient {
  const c = useContext(CoreContext);
  if (!c) throw new Error("CoreContext is missing");
  return c;
}

/** Connects once and exposes the client and its connection state. */
export function useCoreConnection(): { client: CoreClient | null; state: ConnectionState; error?: string } {
  const [client, setClient] = useState<CoreClient | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    let c: CoreClient | undefined;
    let off: (() => void) | undefined;
    resolveEndpoint()
      .then((ep) => {
        if (!active) return;
        c = new CoreClient(ep);
        // The web shell saves keys in the OS keychain through the Core (roadmap/ws-web-shell.md).
        if (usingWebEndpoint()) {
          setCoreKeychain(c);
          setWebClient(c);
        }
        off = c.onState(setState);
        c.connect();
        setClient(c);
      })
      .catch((err: unknown) => {
        if (!active) return;
        // The Shell's message (a string) when the Core did not start; it is in shell.log already.
        const msg = err instanceof Error ? err.message : String(err);
        logToShell("error", `could not get the Core endpoint: ${describeError(err)}`);
        setError(msg);
      });
    return () => {
      active = false;
      off?.();
      c?.close();
    };
  }, []);
  return { client, state, ...(error ? { error } : {}) };
}
