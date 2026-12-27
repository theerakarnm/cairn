import { useTranslation } from "react-i18next";
import { STATUS_FILTERS, type StatusFilter } from "./filter-state";

type Props = { counts: Record<StatusFilter, number>; active: StatusFilter | null; onPick: (status: StatusFilter | null) => void };

/** One tile per status; each counts projects and toggles that filter. Only one is on at a time. */
export function Tiles({ counts, active, onPick }: Props) {
  const { t } = useTranslation();
  return (
    <fieldset className="em-fieldset em-tiles">
      <legend className="em-sr-only">{t("overview.tilesLabel")}</legend>
      {STATUS_FILTERS.map((status) => {
        const isOn = active === status;
        const isSignal = status === "flag" && counts.flag > 0;
        return (
          <button key={status} type="button" aria-pressed={isOn} className={`em-tile ${isOn ? "em-tile--on" : ""} ${isSignal ? "em-tile--signal" : ""}`} onClick={() => onPick(isOn ? null : status)}>
            <span className="em-stat">{counts[status]}</span>
            <span className="em-caption em-muted">{t(`overview.tiles.${status}`)}</span>
          </button>
        );
      })}
    </fieldset>
  );
}
