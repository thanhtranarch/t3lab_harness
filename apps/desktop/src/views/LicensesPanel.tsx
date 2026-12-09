import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";

/** The list written at build time by scripts/third-party.mjs (served next to index.html, never fetched from elsewhere). */
export interface ThirdPartyNotices {
  format: "t3lab-third-party";
  shipped: { name: string; version: string; license: string; parts: string[]; homepage?: string; texts: { file: string; text: number }[] }[];
  downloaded: { group: string; name: string; version: string; license: string; note?: string; url?: string }[];
  texts: string[];
}

export const NOTICES_FILE = "third-party-licenses.json";

/** Where the source code of this GPL-3.0-or-later app is published. */
export const SOURCE_URL = "https://github.com/thanhtranarch/t3lab_harness";

const match = (q: string, ...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));

export function LicensesList({ notices, initialQuery = "" }: { notices: ThirdPartyNotices; initialQuery?: string }) {
  const t = useT();
  const [query, setQuery] = useState(initialQuery);
  const q = query.trim().toLowerCase();
  const shipped = useMemo(() => notices.shipped.filter((p) => match(q, p.name, p.license, p.parts.join(" "))), [notices, q]);
  const downloaded = useMemo(() => notices.downloaded.filter((d) => match(q, d.name, d.license, d.group, d.note)), [notices, q]);
  const groups = [...new Set(downloaded.map((d) => d.group))];
  return (
    <div className="licenses" data-testid="licenses">
      <div className="licenses-search">
        <input className="t3-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("lic.searchPh")} aria-label={t("lic.searchAria")} spellCheck={false} />
        <span className="t3-data t3-faint">{shipped.length + downloaded.length} / {notices.shipped.length + notices.downloaded.length}</span>
      </div>

      <h3 className="t3-label updates-sub">{t("lic.shipped", { n: shipped.length })}</h3>
      <p className="t3-faint hint">{t("lic.shippedHint")}</p>
      <ul className="licenses-list">
        {shipped.map((p) => (
          <li key={`${p.name}@${p.version}`}>
            <details>
              <summary>
                <span className="licenses-name">{p.name}</span> <span className="t3-data t3-faint">{p.version}</span>
                <span className="licenses-meta"><span className="t3-faint">{p.parts.join(", ")}</span> <span className="t3-data">{p.license}</span></span>
              </summary>
              {p.homepage ? <p className="t3-data t3-faint licenses-home">{p.homepage}</p> : null}
              {p.texts.map((tx, i) => (
                <div key={i}>
                  <p className="t3-label licenses-file">{tx.file}</p>
                  <pre className="licenses-text t3-data">{notices.texts[tx.text]}</pre>
                </div>
              ))}
            </details>
          </li>
        ))}
      </ul>

      <h3 className="t3-label updates-sub">{t("lic.downloaded", { n: downloaded.length })}</h3>
      <p className="t3-faint hint">{t("lic.dlHint")}</p>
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
      {!shipped.length && !downloaded.length ? <p className="t3-faint">{t("lic.noMatch", { query })}</p> : null}
    </div>
  );
}

/** Settings → About → Licences. Loads the list from the app's own files when opened. */
export function LicensesPanel() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [notices, setNotices] = useState<ThirdPartyNotices | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || notices) return;
    fetch(`${import.meta.env.BASE_URL}${NOTICES_FILE}`)
      .then((r) => (r.ok ? (r.json() as Promise<ThirdPartyNotices>) : Promise.reject(new Error(`${r.status}`))))
      .then(setNotices)
      .catch((e: unknown) => setError(t("lic.missing", { error: e instanceof Error ? e.message : String(e) })));
  }, [open, notices]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="licenses-panel" id="licences">
      <h3 className="t3-label updates-sub">{t("lic.licences")}</h3>
      <p className="hint" data-testid="own-licence">{t("lic.own", { url: SOURCE_URL })}</p>
      <p className="t3-muted hint">{t("lic.lead")}</p>
      {!open ? (
        <button type="button" className="t3-btn t3-btn--sm" onClick={() => setOpen(true)}>{t("lic.show")}</button>
      ) : error ? (
        <p className="hint err" role="alert">{error}</p>
      ) : notices ? (
        <LicensesList notices={notices} />
      ) : (
        <p className="t3-faint">{t("common.loading")}</p>
      )}
    </div>
  );
}
