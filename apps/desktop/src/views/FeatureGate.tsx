/**
 * The card of a turned-off function (AL.3.3 point 1), and the gate that shows it. What is hidden:
 * core/featureSurfaces.ts.
 */
import { FEATURES, type FeatureRow } from "@t3lab/protocol";
import type { ReactNode } from "react";
import { useT } from "../i18n";

/** The one card a link to a turned-off function shows. `onOpen` goes to Settings → Features (the phone has none). */
export function FeatureOff({ row, onOpen }: { row: FeatureRow; onOpen?: () => void }) {
  const t = useT();
  // The only parent among the features that hide something is the assistant.
  const parent = FEATURES.find((f) => f.id === row.id)?.needs;
  const why = row.lockedBy === "policy" ? t("policy.managed")
    : row.lockedBy === "role" ? (row.minRole ? t("features.roleOnly", { role: t(ROLE[row.minRole]) }) : t("features.teamOff"))
    : row.lockedBy === "parent" && parent === "assistant" ? t("features.needs", { name: t("features.assistant") })
    : row.lockedBy === "project" ? t("features.projectOff")
    : t("features.offCard");
  return (
    <div role="status">
      <p>{why}</p>
      {row.lockedBy === "policy" && row.contact && <p className="t3-muted hint">{t("policy.contact", { contact: row.contact })}</p>}
      {onOpen && <button type="button" className="t3-btn" onClick={onOpen}>{t("features.openPage")}</button>}
    </div>
  );
}

const ROLE = { viewer: "team.roleViewer", member: "team.roleMember", lead: "team.roleLead", owner: "team.roleOwner" } as const;

/** The content, or the card when `row` says its feature is off. */
export function FeatureGate({ row, onOpen, children }: { row: FeatureRow | undefined; onOpen?: () => void; children: ReactNode }) {
  return row && !row.on ? <FeatureOff row={row} {...(onOpen ? { onOpen } : {})} /> : <>{children}</>;
}
