import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router";
import type { OverviewResponse } from "../../worker/board/shape-overview";
import { formatKickerDate } from "../lib/format-date";
import { useNow } from "../lib/use-now";
import { Filters } from "./Filters";
import { doneCount, filterProjects, hasActiveFilters, type OverviewFilters, parseFilters, serializeFilters, tileCounts } from "./filter-state";
import { MobileOverview } from "./MobileOverview";
import { NowPanel } from "./NowPanel";
import { ProjectTable } from "./ProjectTable";
import { Tiles } from "./Tiles";
import { Waiting } from "./Waiting";

/** Scrolls to the section a link such as "/#overview-waiting" points at, once the overview is on screen. */
function useScrollToHash() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash.length <= 1) return;
    document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
}

/** The filters live in the address, so a reload or a shared link shows the same view. */
function useFilters() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = parseFilters(searchParams);
  const change = (patch: Partial<OverviewFilters>) => {
    // Typing replaces the history entry, so Back does not step through every letter.
    setSearchParams(serializeFilters({ ...filters, ...patch }), { replace: "q" in patch });
  };
  return { filters, change };
}

function Subtitle({ waiting }: { waiting: number }) {
  const { t } = useTranslation();
  if (waiting === 0) return <p className="em-muted em-subtitle">{t("overview.nothingWaiting")}</p>;
  return (
    <p className="em-muted em-subtitle">
      {t("overview.waitingLead")} <strong className="em-sig-text">{t("overview.waitingStrong", { count: waiting })}</strong> {t("overview.waitingRest")}
    </p>
  );
}

export function OverviewView({ overview }: { overview: OverviewResponse }) {
  const { t } = useTranslation();
  const now = useNow();
  const { filters, change } = useFilters();
  useScrollToHash();

  const counts = tileCounts(overview.projects);
  const rows = filterProjects(overview.projects, filters);
  const days = filters.done;

  return (
    <>
      <div className="em-title">
        <p className="em-kicker">{formatKickerDate(overview.now)}</p>
        <h1 className="em-heading-l em-heading-page">{t("overview.title")}</h1>
        <div className="em-desktop-only">
          <Subtitle waiting={overview.waiting.length} />
        </div>
      </div>
      <div className="em-desktop">
        <Tiles counts={counts} active={filters.status} onPick={(status) => change({ status })} />
        <div className="em-columns">
          <Waiting waiting={overview.waiting} now={now} />
          <NowPanel running={overview.running} paused={overview.paused} now={now} />
        </div>
        <section aria-labelledby="overview-projects-title" className="em-section">
          <h2 id="overview-projects-title" className="em-heading-m em-thai">
            {t("overview.projectsTitle")}
          </h2>
          <Filters filters={filters} projects={overview.projects} onChange={change} />
          {rows.length > 0 && <ProjectTable projects={rows} now={now} />}
          {rows.length === 0 && <p className="em-empty">{overview.projects.length === 0 ? t("overview.noProjects") : t("overview.empty")}</p>}
          <p className="em-caption em-muted">{t("overview.doneFooter", { days, count: doneCount(overview, days, filters.project) })}</p>
        </section>
      </div>
      <MobileOverview overview={overview} counts={counts} rows={rows} isFiltered={hasActiveFilters(filters)} />
    </>
  );
}
