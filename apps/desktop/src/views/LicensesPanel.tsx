import { useEffect, useMemo, useState } from "react";

/** The list written at build time by scripts/third-party.mjs (served next to index.html, never fetched from elsewhere). */
export interface ThirdPartyNotices {
  format: "t3lab-third-party";
  shipped: { name: string; version: string; license: string; parts: string[]; homepage?: string; texts: { file: string; text: number }[] }[];
  downloaded: { group: string; name: string; version: string; license: string; note?: string; url?: string }[];
  texts: string[];
}

export const NOTICES_FILE = "third-party-licenses.json";

const match = (q: string, ...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));

export function LicensesList({ notices, initialQuery = "" }: { notices: ThirdPartyNotices; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const q = query.trim().toLowerCase();
  const shipped = useMemo(() => notices.shipped.filter((p) => match(q, p.name, p.license, p.parts.join(" "))), [notices, q]);
  const downloaded = useMemo(() => notices.downloaded.filter((d) => match(q, d.name, d.license, d.group, d.note)), [notices, q]);
  const groups = [...new Set(downloaded.map((d) => d.group))];
  return (
    <div className="licenses" data-testid="licenses">
      <div className="licenses-search">
        <input className="t3-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or licence (MIT, MPL-2.0, LGPL…)" aria-label="Search licences" spellCheck={false} />
        <span className="t3-data t3-faint">{shipped.length + downloaded.length} / {notices.shipped.length + notices.downloaded.length}</span>
      </div>

      <h3 className="t3-label updates-sub">Shipped with the app ({shipped.length})</h3>
      <p className="t3-faint hint">In the installer: the Core, the t3lab CLI, the UI, the bundled Node.js and uv, and the report fonts. Open one to read its licence.</p>
      <ul className="licenses-list">
        {shipped.map((p) => (
          <li key={`${p.name}@${p.version}`}>
            <details>
              <summary>
                <span className="licenses-name">{p.name}</span> <span className="t3-data t3-faint">{p.version}</span>
                <span className="licenses-meta"><span className="t3-faint">{p.parts.join(", ")}</span> <span className="t3-data">{p.license}</span></span>
              </summary>
              {p.homepage ? <p className="t3-data t3-faint licenses-home">{p.homepage}</p> : null}
              {p.texts.map((t, i) => (
                <div key={i}>
                  <p className="t3-label licenses-file">{t.file}</p>
                  <pre className="licenses-text t3-data">{notices.texts[t.text]}</pre>
                </div>
              ))}
            </details>
          </li>
        ))}
      </ul>

      <h3 className="t3-label updates-sub">Downloaded on your click ({downloaded.length})</h3>
      <p className="t3-faint hint">Not in the installer. Fetched only when you turn on a part, install a model or a server, or open a cloud model; each keeps its own licence files.</p>
      {groups.map((g) => (
        <div key={g}>
          <p className="t3-muted licenses-group">{g}</p>
          <ul className="licenses-list">
            {downloaded.filter((d) => d.group === g).map((d) => (
              <li key={`${d.name}@${d.version}`} className="licenses-row">
                <span className="licenses-name">{d.name}</span> <span className="t3-data t3-faint">{d.version}</span>
                <span className="licenses-meta"><span className="t3-data">{d.license}</span></span>
                {d.note ? <p className="t3-faint hint licenses-note">{d.note}</p> : null}
                {d.url ? <p className="t3-data t3-faint licenses-home">{d.url}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!shipped.length && !downloaded.length ? <p className="t3-faint">Nothing matches “{query}”.</p> : null}
    </div>
  );
}

/** Settings → About → Licences. Loads the list from the app's own files when opened. */
export function LicensesPanel() {
  const [open, setOpen] = useState(false);
  const [notices, setNotices] = useState<ThirdPartyNotices | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || notices) return;
    fetch(`${import.meta.env.BASE_URL}${NOTICES_FILE}`)
      .then((r) => (r.ok ? (r.json() as Promise<ThirdPartyNotices>) : Promise.reject(new Error(`${r.status}`))))
      .then(setNotices)
      .catch((e: unknown) => setError(`The licence list is not in this build (${e instanceof Error ? e.message : String(e)}). THIRD_PARTY_NOTICES.txt in the install folder has the same text.`));
  }, [open, notices]);
  return (
    <div className="licenses-panel" id="licences">
      <h3 className="t3-label updates-sub">Licences</h3>
      <p className="t3-muted hint">Third-party software in T3Lab Harness and the parts it downloads when you ask, with their licences.</p>
      {!open ? (
        <button type="button" className="t3-btn t3-btn--sm" onClick={() => setOpen(true)}>Show licences</button>
      ) : error ? (
        <p className="hint err" role="alert">{error}</p>
      ) : notices ? (
        <LicensesList notices={notices} />
      ) : (
        <p className="t3-faint">Loading…</p>
      )}
    </div>
  );
}
