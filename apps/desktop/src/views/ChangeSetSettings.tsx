import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";

/** Settings → Change sets (docs/architecture.md 5.8): stage the assistant's file writes for review. */
export function ChangeSetSettings() {
  const core = useCore();
  const [on, setOn] = useState<boolean>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    core.call("changeset.settings", {}).then((s) => setOn(s.stageWrites), (e: Error) => setError(e.message));
  }, [core]);

  const toggle = (v: boolean) => {
    setError(undefined);
    core.call("changeset.setSettings", { settings: { stageWrites: v } }).then((s) => setOn(s.stageWrites), (e: Error) => setError(e.message));
  };

  return (
    <>
      <p className="t3-muted lead">
        When the assistant writes a file in the project folder, the change waits in the chat's change set. You see a diff and press
        Apply or Discard. Files that external agents write with their own tools are written at once after you allow it; the change set
        keeps the old text so you can undo them.
      </p>
      <div className="guard-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={!!on} aria-label="Review file writes before they reach the folder" disabled={on === undefined} onClick={() => toggle(!on)} />
        <span>{on === undefined ? "…" : on ? "Review file writes before they reach the project folder" : "Off: each write asks, then goes to the folder at once"}</span>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );
}
