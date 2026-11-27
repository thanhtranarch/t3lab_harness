import { useEffect, useMemo, useRef, useState } from "react";
import { useCore } from "../core/useCore";
import { viewerBridge, viewerFrameUrl } from "../models/apsViewerBridge";
import { useT } from "../i18n";

/**
 * A cloud model in the Autodesk Viewer. The Viewer runs in a frame the Core serves with its own
 * CSP (the only place Autodesk's hosts are allowed); its script loads from Autodesk's CDN only now.
 */
export function ApsViewer({ urn, name }: { urn: string; name: string }) {
  const t = useT();
  const core = useCore();
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<{ state: "loading" | "loaded" | "error"; text?: string }>({ state: "loading" });
  const [picked, setPicked] = useState<{ externalId?: string; name?: string }[]>([]);
  const origin = core.coreOrigin();

  const bridge = useMemo(
    () =>
      origin
        ? viewerBridge({
            frame: () => frame.current?.contentWindow,
            origin,
            urn,
            token: () => core.call("aps.viewerToken", {}),
            onState: setState,
            onSelection: setPicked,
          })
        : undefined,
    [core, origin, urn],
  );
  useEffect(() => {
    if (!bridge) return;
    window.addEventListener("message", bridge.onMessage);
    return () => window.removeEventListener("message", bridge.onMessage);
  }, [bridge]);

  if (!origin) return <section className="t3-tile empty-view"><p className="t3-muted">{t("models.cloudInDesktop")}</p></section>;
  return (
    <section className="t3-tile mdl-main" aria-label={t("models.cloudOf", { name })}>
      <iframe ref={frame} className="aps-frame" title={`Autodesk Viewer: ${name}`} src={viewerFrameUrl(origin)} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />
      <div className="t3-float mdl-bar">
        <span className="t3-data">{name}</span>
        <span className={`t3-status ${state.state === "loaded" ? "t3-status--ok" : state.state === "error" ? "t3-status--err" : "t3-status--run"}`}>
          {state.state === "loaded" ? "Autodesk Viewer" : state.state === "error" ? t("models.notOpened") : t("common.loading")}
        </span>
      </div>
      {state.state === "error" && <div className="t3-float mdl-error" role="alert">{state.text}</div>}
      {picked.length > 0 && (
        <section className="t3-float props-card mdl-props" aria-label={t("models.selEl")}>
          <h2 className="t3-title">{picked[0]!.name ?? t("cs.element")}</h2>
          <dl className="props">
            <dt className="t3-label">{t("models.extId")}</dt>
            <dd className="t3-data">{picked[0]!.externalId ?? "-"}</dd>
            {picked.length > 1 && <><dt className="t3-label">{t("models.selected")}</dt><dd className="t3-data">{picked.length}</dd></>}
          </dl>
        </section>
      )}
    </section>
  );
}
