import { createContext, useContext, useEffect, useState } from "react";
import { CoreClient, resolveEndpoint, type ConnectionState } from "./client";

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
    let c: CoreClient | undefined;
    let off: (() => void) | undefined;
    resolveEndpoint()
      .then((ep) => {
        c = new CoreClient(ep);
        off = c.onState(setState);
        c.connect();
        setClient(c);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    return () => {
      off?.();
      c?.close();
    };
  }, []);
  return { client, state, ...(error ? { error } : {}) };
}
