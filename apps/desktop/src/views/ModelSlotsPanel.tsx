/**
 * Settings → Local model → Model slots (LM19): one model per function. The person picks the account
 * and the model from the server's live list; a slot with no model borrows another slot's.
 */
import type { ModelInfo, ModelSlot, ProviderAccount, SlotConfig, SlotView } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Info } from "./Sections";

export function SlotRow({ view, accounts, onSave }: { view: SlotView; accounts: ProviderAccount[]; onSave: (slot: ModelSlot, config: SlotConfig) => void }) {
  const t = useT();
  const core = useCore();
  const first = view.config.targets[0];
  const [accountId, setAccountId] = useState(first?.accountId ?? "");
  const [models, setModels] = useState<ModelInfo[]>();
  useEffect(() => {
    setModels(undefined);
    if (accountId) core.call("provider.models", { accountId }).then(setModels, () => setModels([]));
  }, [core, accountId]);
  const rest = view.config.targets.slice(1);
  const save = (patch: { accountId?: string; model?: string; keep?: number | null }) => {
    const acc = patch.accountId ?? accountId;
    const model = patch.model ?? (patch.accountId ? "" : first?.model ?? "");
    const keep = patch.keep === undefined ? view.config.keepLoadedMinutes : patch.keep ?? undefined;
    const targets = acc && model ? [{ accountId: acc, model }, ...rest.filter((x) => x.accountId !== acc || x.model !== model)] : rest;
    onSave(view.slot, { targets, ...(keep !== undefined ? { keepLoadedMinutes: keep } : {}) });
  };
  const status = view.resolved
    ? view.resolved.slot === view.slot
      ? t(view.resolved.loaded ? "lm.slotLoaded" : "lm.slotReady", { model: view.resolved.target.model })
      : t("lm.slotBorrows", { slot: t(`lm.slot_${view.resolved.slot}`), model: view.resolved.target.model })
    : view.config.targets.length ? t("lm.slotMissing") : t("lm.slotNone");
  return (
    <tr>
      <th scope="row">{t(`lm.slot_${view.slot}`)}<p className="t3-faint hint">{t(`lm.slotHint_${view.slot}`)}</p></th>
      <td>
        <select aria-label={t("common.provider")} value={accountId} onChange={(e) => { setAccountId(e.target.value); if (!e.target.value) save({ accountId: "" }); }}>
          <option value="">{t("lm.slotNoModel")}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </td>
      <td>
        <select aria-label={t("common.model")} value={first?.accountId === accountId ? first.model : ""} disabled={!accountId || !models} onChange={(e) => save({ model: e.target.value })}>
          <option value="">{models ? t("lm.slotPick") : t("common.loading")}</option>
          {models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
      </td>
      <td>
        <input className="t3-input t3-data lm-num" type="number" min={0} max={1440} aria-label={t("lm.slotKeep")} placeholder={t("lm.slotKeepDefault")} value={view.config.keepLoadedMinutes ?? ""}
          onChange={(e) => { const v = e.target.value.trim(); const n = Math.round(Number(v)); if (!v) save({ keep: null }); else if (n >= 0 && n <= 1440) save({ keep: n }); }} />
      </td>
      <td className="hint">{status}</td>
    </tr>
  );
}

export function ModelSlotsPanel({ accounts }: { accounts: ProviderAccount[] }) {
  const t = useT();
  const core = useCore();
  const [slots, setSlots] = useState<SlotView[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("modelSlots.get", {}).then((r) => setSlots(r.slots), (e: Error) => setError(e.message));
  }, [core]);
  const onSave = (slot: ModelSlot, config: SlotConfig) =>
    core.call("modelSlots.set", { slot, config }).then((r) => { setSlots(r.slots); setError(undefined); }, (e: Error) => setError(e.message));
  return (
    <div className="lm-slots">
      <Info text={t("lm.slotsLead")} />
      {error && <p className="hint err" role="alert">{error}</p>}
      {slots && (
        <table className="t3-table">
          <thead><tr><th>{t("lm.slot")}</th><th>{t("common.provider")}</th><th>{t("common.model")}</th><th>{t("lm.slotKeep")}</th><th>{t("lm.slotNow")}</th></tr></thead>
          <tbody>{slots.map((v) => <SlotRow key={v.slot} view={v} accounts={accounts} onSave={onSave} />)}</tbody>
        </table>
      )}
    </div>
  );
}
