/**
 * The zone map (roadmap/ab-bim-assistant.md AB.10, card BA11): a matrix of counts, levels ×
 * disciplines; each cell the open task cards plus the open issues there. Every cell shows its
 * number (never colour alone); the shade says low or high; "!" marks an item due within 7 days.
 * Cells are buttons: Tab moves between them, Enter filters Today to that level.
 *
 * A heat grid of numbers, not a grid of chats: QN15 (no Grid view of chats) is not affected.
 */
import type { AssistantZoneMap } from "@t3lab/protocol";
import { disciplineCode } from "../core/today";
import { useT } from "../i18n";

export interface ZoneMapGridProps {
  map: AssistantZoneMap;
  /** A cell was chosen: its level zone (or "unsorted") and discipline column. */
  onPick?: (zoneId: string, discipline: string) => void;
}

export function ZoneMapGrid({ map, onPick }: ZoneMapGridProps) {
  const t = useT();
  const col = (c: string) => (c === "other" ? t("zones.mapOther") : disciplineCode(c));
  if (!map.rows.length) return <p className="t3-muted">{t("zones.mapEmpty")}</p>;
  return (
    <div className="zone-map-wrap">
      <table className="t3-table zone-map" aria-label={t("zones.mapTitle")}>
        <thead>
          <tr>
            <th scope="col" className="t3-label">{t("zones.mapLevel")}</th>
            {map.columns.map((c) => <th key={c} scope="col" className="t3-label n">{col(c)}</th>)}
          </tr>
        </thead>
        <tbody>
          {map.rows.map((r, i) => (
            <tr key={r.zoneId}>
              <th scope="row">{r.zoneId === "unsorted" ? t("today.unsorted") : r.label}</th>
              {map.cells[i]!.map((cell) => {
                const label = t("zones.mapCell", { level: r.zoneId === "unsorted" ? t("today.unsorted") : r.label, discipline: col(cell.discipline), cards: cell.cards, issues: cell.issues });
                return (
                  <td key={cell.discipline} className="n">
                    <button
                      type="button"
                      className="zone-map-cell t3-data"
                      data-level={cell.level}
                      data-due={cell.dueSoon ? "soon" : undefined}
                      aria-label={cell.dueSoon ? `${label} ${t("zones.mapDueSoon")}` : label}
                      title={label}
                      disabled={!onPick || cell.total === 0}
                      onClick={() => onPick?.(cell.zoneId, cell.discipline)}
                    >
                      {cell.total === 0 ? "0" : cell.total}{cell.dueSoon ? "!" : ""}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="t3-faint zone-map-legend">{t("zones.mapLegend")}</p>
    </div>
  );
}
