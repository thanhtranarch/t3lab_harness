import { FEATURES, maskProxyUrl, policyAllowsFeature, policyManages, policyUpdateChannels, type FeatureId, type ItPolicy, type ItPolicyState } from "@t3lab/protocol";
import type { ReactNode } from "react";
import { useT, type MessageKey, type T } from "../i18n";
import { modeLabel } from "../i18n/labels";
import { NAME } from "./FeaturesSettings";

/** Features whose policy field has its own line below. */
const OWN_LINE: ReadonlySet<FeatureId> = new Set<FeatureId>(["externalAgents", "desktopControl", "webConnector", "phones", "teamSync", "teamsPosts", "cli"]);

/** One line per function the policy turns off (FT10); a part of a function that is off as a whole is not listed again. */
function featureLines(p: ItPolicy, t: T): string[] {
  return FEATURES.filter((f) => !OWN_LINE.has(f.id) && !policyAllowsFeature(f.id, p) && (!f.needs || policyAllowsFeature(f.needs, p)))
    .map((f) => t("policy.lineFeatureOff", { name: f.needs ? `${t(NAME[f.needs])} · ${t(NAME[f.id])}` : t(NAME[f.id]) }));
}

/**
 * "Managed by your organization": shown in a Settings or Connections section the IT policy limits
 * (docs/it-deployment.md), with what it decides and whom to ask.
 */
export function PolicyNote({ state, show = true, children }: { state: ItPolicyState | undefined; show?: boolean; children?: ReactNode }) {
  const t = useT();
  if (!state || !show) return null;
  const contact = state.policy.contact;
  return (
    <div className="policy-note t3-card" role="note">
      <span className="t3-status t3-status--warn">{t("policy.managed")}</span>
      {children && <p className="policy-note-text">{children}</p>}
      {state.error && <p className="hint warn">{t("policy.broken")}</p>}
      <p className="t3-muted hint">{contact ? t("policy.contact", { contact }) : t("policy.noContact")}</p>
    </div>
  );
}

/** One line per field that limits something, for the summary in Settings. */
export function policyLines(p: ItPolicy, t: T): string[] {
  const list = (v: "on" | "off" | string[] | undefined, off: MessageKey, only: MessageKey) =>
    v === "off" ? [t(off)] : Array.isArray(v) ? [t(only, { list: v.length ? v.join(", ") : t("policy.nothing") })] : [];
  const lines: string[] = [];
  if (p.maxMode) lines.push(t("policy.lineMaxMode", { mode: modeLabel(p.maxMode) }));
  if (p.autoApprove === "off") lines.push(t("autoApprove.policyOff"));
  if (p.remoteClients === "off") lines.push(t("policy.lineRemoteOff"));
  else if (p.lanListener === "off") lines.push(t("policy.lineLanOff"));
  lines.push(...list(p.externalAgents, "policy.lineAgentsOff", "policy.lineAgentsOnly"));
  if (p.cliAccess === "off") lines.push(t("policy.lineCliOff"));
  if (p.a2aPublish === "off") lines.push(t("policy.linePublishOff"));
  if (p.webConnector === "off") lines.push(t("policy.lineWebOff"));
  if (p.teamsPosts === "off") lines.push(t("policy.lineTeamsPostsOff"));
  else if (p.teamsInbound === "off") lines.push(t("policy.lineTeamsInboundOff"));
  if (p.desktopControl === "off") lines.push(t("policy.lineDesktopOff"));
  if (p.extensions === "off") lines.push(t("policy.lineExtensionsOff"));
  lines.push(...list(p.mcpCatalog, "policy.lineCatalogOff", "policy.lineCatalogOnly"));
  lines.push(...list(p.cloudProviders, "policy.lineCloudOff", "policy.lineCloudOnly"));
  if (p.cloudFallback === "off" && p.cloudProviders !== "off") lines.push(t("policy.lineFallbackOff"));
  if (p.teamSync === "off") lines.push(t("policy.lineTeamOff"));
  else if (p.teamSync === "follow") lines.push(t("policy.lineTeamFollow"));
  if (p.teamFolder && p.teamSync !== "off") lines.push(t("policy.lineTeamFolder", { folder: p.teamFolder }));
  const ch = policyUpdateChannels(p);
  if (!ch.length) lines.push(t("policy.lineUpdatesOff"));
  else if (ch.length === 1) lines.push(t("policy.lineUpdatesOnly", { channel: ch[0]! }));
  if (p.proxy) {
    lines.push(p.proxy.mode === "manual" && p.proxy.url ? t("policy.lineProxyManual", { proxy: maskProxyUrl(p.proxy.url) }) : t("policy.lineProxySystem"));
    if (p.proxy.caFile) lines.push(t("policy.lineProxyCa", { file: p.proxy.caFile }));
  }
  if (p.microsoftClientId) lines.push(t("policy.lineMsClient", { id: p.microsoftClientId }));
  if (p.microsoftTenant) lines.push(t("policy.lineMsTenant", { id: p.microsoftTenant }));
  if (p.apsClientId) lines.push(t("policy.lineApsClient", { id: p.apsClientId }));
  lines.push(...featureLines(p, t));
  return lines;
}

/** The summary at the top of Settings: every field in force, the file and the contact. */
export function PolicySummary({ state }: { state: ItPolicyState | undefined }) {
  const t = useT();
  if (!state || (!policyManages(state.policy) && !state.error)) return null;
  return (
    <section className="policy-summary" aria-labelledby="policy-title">
      <h2 className="t3-title section" id="policy-title">{t("policy.title")}</h2>
      <PolicyNote state={state}>{t("policy.lead")}</PolicyNote>
      <ul className="policy-lines">
        {policyLines(state.policy, t).map((l) => <li key={l}>{l}</li>)}
      </ul>
      {state.file && <p className="t3-faint hint">{t("policy.file", { file: state.file })}</p>}
      {state.error && <p className="t3-faint hint t3-data">{state.error}</p>}
    </section>
  );
}
