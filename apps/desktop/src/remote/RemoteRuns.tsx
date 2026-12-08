/** Containers of the phone views in RemoteParts.tsx: they call the Core with the device token. */
import type { BatchRun, ChangeSet, DeviceScope } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { BatchDetailView, BatchListView, BatchWriteReviewView, RevitReviewCards } from "./RemoteParts";
import { useT } from "../i18n";
import { useTwoPane } from "./viewport";

/** Runs a call with a busy flag and an error line. */
function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act };
}

/** A Revit change set on the phone: exclude, select in Revit, apply, discard. */
export function RevitReview({ changeSet, onChanged }: { changeSet: ChangeSet; onChanged?: () => void }) {
  const t = useT();
  const core = useCore();
  const { busy, error, act: run } = useAct();
  const act = (f: () => Promise<unknown>) => run(f).finally(() => onChanged?.());
  const [note, setNote] = useState<string>();
  const id = changeSet.id;
  return (
    <RevitReviewCards changeSet={changeSet} busy={busy} error={error} note={note}
      onExclude={(itemId, excluded) => void act(() => core.call("changeset.exclude", { changeSetId: id, itemId, excluded }))}
      onApply={() => void act(() => core.call("changeset.apply", { changeSetId: id }))}
      onDiscard={() => void act(() => core.call("changeset.discard", { changeSetId: id }))}
      onSelect={() => void act(async () => {
        const r = await core.call("changeset.select", { changeSetId: id });
        setNote(t("cs.selected", { elements: t("run.elements", { count: r.selected }) }));
      })} />
  );
}

/** A write batch in review on the phone. */
export function BatchReview({ b }: { b: BatchRun }) {
  const core = useCore();
  const { busy, error, act } = useAct();
  return (
    <BatchWriteReviewView b={b} busy={busy} error={error}
      onExclude={(path, excluded) => void act(() => core.call("batch.exclude", { id: b.id, path, excluded }))}
      onApply={(save) => void act(() => core.call("batch.apply", { id: b.id, save }))}
      onDiscard={() => void act(() => core.call("batch.discard", { id: b.id }))} />
  );
}

/** Every batch, kept up to date by the Core's pushes (newest copy by rev). */
export function useBatches(enabled: boolean): BatchRun[] | undefined {
  const core = useCore();
  const [batches, setBatches] = useState<BatchRun[]>();
  useEffect(() => {
    if (!enabled) return;
    let off: (() => void) | undefined;
    let gone = false;
    const merge = (b: BatchRun) => setBatches((xs) => {
      const cur = xs ?? [];
      const old = cur.find((x) => x.id === b.id);
      if (old && (old.rev ?? 0) > (b.rev ?? 0)) return cur;
      return old ? cur.map((x) => (x.id === b.id ? b : x)) : [b, ...cur];
    });
    core.call("batch.list", {}).then((l) => !gone && setBatches(l), () => !gone && setBatches([]));
    void core.watchBatches(merge).then((o) => (gone ? o() : (off = o)), () => {});
    return () => {
      gone = true;
      off?.();
    };
  }, [core, enabled]);
  return batches;
}

/** The "Batch" entry: the list, one batch's progress and report, and Start / Run again / Stop. */
export function RemoteBatch({ scopes }: { scopes: DeviceScope[] }) {
  const t = useT();
  const core = useCore();
  const canStart = scopes.includes("send");
  const batches = useBatches(true);
  const twoPane = useTwoPane();
  const [openId, setOpenId] = useState<string>();
  const { busy, error, act } = useAct();
  const b = batches?.find((x) => x.id === openId);
  const rerun = (x: BatchRun) =>
    act(async () => {
      const started = await core.call("batch.start", { title: x.title, files: x.files.map((f) => f.path), task: x.task, options: x.options, ...(x.folder ? { folder: x.folder } : {}) });
      setOpenId(started.id);
    });
  const detail = b ? (
    b.state === "review" ? (
      scopes.includes("approve") ? <BatchReview b={b} /> : <p className="t3-muted">{t("phone.waitsReview")}</p>
    ) : (
      <BatchDetailView b={b} busy={busy} error={error} canStart={canStart}
        onStart={() => void act(() => core.call("batch.start", { id: b.id }))}
        onRerun={() => void rerun(b)}
        onCancel={() => void act(() => core.call("batch.cancel", { id: b.id }))} />
    )
  ) : undefined;
  const list = (
    <>
      <p className="t3-faint hint">{t("phone.rerunHint")}</p>
      <BatchListView batches={batches} onOpen={setOpenId} current={twoPane ? openId : undefined} />
    </>
  );
  // Tablets: the list stays beside the open batch.
  if (twoPane) {
    return (
      <div className="remote-split">
        <main className="remote-page">
          <div className="remote-head">
            <h1 className="t3-title">{t("batch.runs")}</h1>
          </div>
          {list}
        </main>
        {detail ? <section className="remote-page" aria-label={b!.title}>{detail}</section> : <p className="t3-muted remote-split-empty">{t("phone.pickBatch")}</p>}
      </div>
    );
  }
  return (
    <main className="remote-page">
      <div className="remote-head">
        {b && (
          <button className="t3-icon-btn" title={t("phone.backBatches")} onClick={() => setOpenId(undefined)}>
            <i className="codicon codicon-arrow-left" aria-hidden="true" />
          </button>
        )}
        <h1 className="t3-title">{t("batch.runs")}</h1>
      </div>
      {detail ?? list}
    </main>
  );
}
