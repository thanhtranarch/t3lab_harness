import { forwardRef, useState, type InputHTMLAttributes } from "react";
import { inShell } from "../core/secrets";
import { useT } from "../i18n";

export interface FileFilter {
  name: string;
  extensions: string[];
}

/**
 * The native folder (or file) picker through the Tauri dialog plugin. Undefined in a browser,
 * where there is no Shell: the field is then a plain text input.
 */
export async function pickPath(opts: { kind: "folder" | "file"; title: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | undefined> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    directory: opts.kind === "folder",
    multiple: false,
    title: opts.title,
    ...(opts.defaultPath ? { defaultPath: opts.defaultPath } : {}),
    ...(opts.kind === "file" && opts.filters?.length ? { filters: opts.filters } : {}),
  });
  return typeof picked === "string" ? picked : undefined;
}

export interface FolderFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> {
  value: string;
  onChange: (value: string) => void;
  /** Called after Browse picked a path (after onChange), not for typing. */
  onPick?: (value: string) => void;
  /** "file" picks one file (with `filters`); the default picks a folder. */
  kind?: "folder" | "file";
  filters?: FileFilter[];
  /** Classes of the wrapper (the input inside keeps t3-input t3-data). */
  className?: string;
  /** Shows the Browse button even outside the Shell (tests). */
  forceBrowse?: boolean;
}

/**
 * A path field: a text input and "Browse…", which opens the native picker in the desktop app.
 * Typing a path still works everywhere (a UNC path, or the browser demo, which has no picker).
 */
export const FolderField = forwardRef<HTMLInputElement, FolderFieldProps>(function FolderField({ value, onChange, onPick, kind = "folder", filters, forceBrowse, className, disabled, ...input }, ref) {
  const t = useT();
  const [error, setError] = useState<string>();
  const canBrowse = forceBrowse || inShell();
  const browse = async () => {
    setError(undefined);
    try {
      const picked = await pickPath({ kind, title: t(kind === "file" ? "project.browseFileTitle" : "project.browseTitle"), ...(value.trim() ? { defaultPath: value.trim() } : {}), ...(filters ? { filters } : {}) });
      if (picked) {
        onChange(picked);
        onPick?.(picked);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <span className={`folder-field${className ? ` ${className}` : ""}`}>
      <span className="folder-field-row">
        <input ref={ref} className="t3-input t3-data" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} {...input} />
        {canBrowse && (
          <button type="button" className="t3-btn t3-btn--sm" disabled={disabled} onClick={() => void browse()}>
            {t("project.browse")}
          </button>
        )}
      </span>
      {error && <span className="hint err" role="alert">{error}</span>}
    </span>
  );
});
