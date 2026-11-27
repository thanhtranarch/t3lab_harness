import { APS_VIEWER_ROUTE } from "@t3lab/protocol";

/** Messages between the Model view and the APS Viewer frame the Core serves. */
export type FromFrame =
  | { type: "t3-aps-ready" }
  | { type: "t3-aps-token" }
  | { type: "t3-aps-loaded" }
  | { type: "t3-aps-error"; code?: number; text: string }
  | { type: "t3-aps-selection"; items: { dbId: number; externalId?: string; name?: string }[] };

export interface ViewerBridgeOptions {
  /** The frame's window (iframe.contentWindow). */
  frame: () => Window | null | undefined;
  /** The Core's origin: tokens are posted to it only. */
  origin: string;
  urn: string;
  /** Asks the Core for an access token (aps.viewerToken). */
  token: () => Promise<{ accessToken: string; expiresIn: number }>;
  onState: (s: { state: "loading" | "loaded" | "error"; text?: string }) => void;
  onSelection?: (items: { externalId?: string; name?: string }[]) => void;
}

export const viewerFrameUrl = (origin: string) => `${origin}${APS_VIEWER_ROUTE}`;

/**
 * Answers the frame: on "ready" sends the URN and a token, on "token" a fresh token. Messages
 * from any other window or origin are ignored, and tokens go to the Core's origin only.
 * Returns the message handler (to add to window) and a function to isolate elements.
 */
export function viewerBridge(o: ViewerBridgeOptions): { onMessage: (e: MessageEvent) => void; isolate: (externalIds: string[]) => void } {
  const post = (m: unknown) => o.frame()?.postMessage(m, o.origin);
  const send = async (type: "t3-aps-open" | "t3-aps-token") => {
    try {
      const t = await o.token();
      post({ type, urn: o.urn, token: t.accessToken, expiresIn: t.expiresIn });
    } catch (err) {
      o.onState({ state: "error", text: err instanceof Error ? err.message : String(err) });
    }
  };
  return {
    onMessage: (e: MessageEvent) => {
      if (e.origin !== o.origin || e.source !== o.frame()) return;
      const m = e.data as FromFrame;
      if (!m || typeof m !== "object") return;
      if (m.type === "t3-aps-ready") {
        o.onState({ state: "loading" });
        void send("t3-aps-open");
      } else if (m.type === "t3-aps-token") void send("t3-aps-token");
      else if (m.type === "t3-aps-loaded") o.onState({ state: "loaded" });
      else if (m.type === "t3-aps-error") o.onState({ state: "error", text: m.text });
      else if (m.type === "t3-aps-selection") o.onSelection?.(m.items);
    },
    isolate: (externalIds) => post({ type: "t3-aps-isolate", externalIds }),
  };
}
