import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OverviewItem, OverviewProject, OverviewResponse } from "../../worker/board/shape-overview";
import { formatClock } from "../lib/format-date";
import { Badge } from "../project/Badges";
import type { StatusFilter } from "./filter-state";

/** Items shown per project on a phone; the rest are counted, not listed. */
const ITEMS_SHOWN = 5;

const COLUMNS = ["queue", "spec", "doing", "pr"] as const;
type Column = (typeof COLUMNS)[number];

/** The list that opens first: what is being worked on, then PRs, then what is next. */
function firstColumn(project: OverviewProject): Column {
  return (["doing", "pr", "spec", "queue"] as const).find((column) => project.counts[column] > 0) ?? "doing";
}

function ItemRow({ item }: { item: OverviewItem }) {
  const { t } = useTranslation();
  return (
    <Link to={item.path} className="em-m-item">
      <span className="em-body-s em-m-item-title">{item.title}</span>
      {item.isFlagged && <span className="em-signal">{t("overview.itemFlag")}</span>}
      {item.isStale && <Badge tone="danger">{t("overview.itemStale")}</Badge>}
    </Link>
  );
}

function ProjectAccordion({ project }: { project: OverviewProject }) {
  const { t } = useTranslation();
  const [column, setColumn] = useState<Column>(() => firstColumn(project));
  const items = project.items[column];
  const total = COLUMNS.reduce((sum, name) => sum + project.counts[name], 0);
  return (
    <details className="em-m-project" open={project.flagCount > 0}>
      <summary className="em-m-summary">
        <span className="em-m-chevron" aria-hidden="true">
          ▸
        </span>
        <span className="em-m-name">{project.name}</span>
        {project.flagCount > 0 && (
          <span className="em-signal">
            <span className="em-dot" aria-hidden="true" />
            {t("overview.itemFlag")}
          </span>
        )}
        <span className="em-data em-subtle">{t("overview.mobile.workCount", { count: total })}</span>
      </summary>
      <div role="tablist" aria-label={t("overview.mobile.columnsLabel")} className="em-m-chips">
        {COLUMNS.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={name === column} className={`em-chip ${name === column ? "em-chip--on" : ""}`} onClick={() => setColumn(name)}>
            {t(`overview.mobile.columns.${name}`)} <span className="em-data">{project.counts[name]}</span>
          </button>
        ))}
      </div>
      {items.slice(0, ITEMS_SHOWN).map((item) => (
        <ItemRow key={item.id} item={item} />
      ))}
      {items.length > ITEMS_SHOWN && <p className="em-caption em-subtle em-m-note">{t("overview.mobile.more", { count: items.length - ITEMS_SHOWN })}</p>}
      {items.length === 0 && <p className="em-caption em-subtle em-m-note">{t("overview.mobile.noItems")}</p>}
    </details>
  );
}

type Props = { overview: OverviewResponse; counts: Record<StatusFilter, number>; rows: readonly OverviewProject[]; isFiltered: boolean };

/** The phone layout: a summary line, the newest flag, the running lane, then the projects that pass the address filters as an accordion. The summary, top flag and running lane are global like on the wide layout. A phone has no filter controls, so a notice with a link to the plain overview is the way out. */
export function MobileOverview({ overview, counts, rows, isFiltered }: Props) {
  const { t } = useTranslation();
  const [top] = overview.waiting;
  const { running } = overview;
  return (
    <div className="em-mobile">
      <p className="em-caption em-muted">
        {overview.waiting.length === 0 ? (
          t("overview.mobile.nothingWaiting")
        ) : (
          <>
            {t("overview.mobile.lead")} <strong className="em-sig-text">{t("overview.mobile.waitingStrong", { count: overview.waiting.length })}</strong>
          </>
        )}{" "}
        {t("overview.mobile.rest", { running: counts.run, paused: counts.limit, stale: counts.stale })}
      </p>
      {top !== undefined && (
        <Link to={top.path} className="em-m-top">
          <span className="em-caption em-m-top-kicker">
            <span className="em-dot em-dot--signal" aria-hidden="true" />
            {t("overview.mobile.waitingFrom", { project: top.projectName })}
          </span>
          <span className="em-body-s em-strong">{top.title}</span>
          <span className="em-caption em-muted">{top.reason}</span>
        </Link>
      )}
      {running !== null && (
        <div className="em-m-running">
          <Badge tone="indigo">{t("laneState.running")}</Badge>
          <span className="em-caption em-m-running-name">
            {running.projectName} · <Link to={running.path} className="em-link">{running.laneName}</Link>
          </span>
          <span className="em-data em-muted">{t("overview.mobile.until", { time: formatClock(running.leaseExpiresAt) })}</span>
        </div>
      )}
      {isFiltered && (
        <p className="em-caption em-muted">
          {t("overview.mobile.filtered", { shown: rows.length, total: overview.projects.length })} <Link to="/" className="em-link">{t("overview.mobile.clearFilters")}</Link>
        </p>
      )}
      {isFiltered && rows.length === 0 && <p className="em-empty">{t("overview.empty")}</p>}
      <div className="em-m-list">
        {rows.map((project) => (
          <ProjectAccordion key={project.slug} project={project} />
        ))}
      </div>
      <p className="em-caption em-subtle em-m-hint">{t("overview.mobile.accordionHint")}</p>
    </div>
  );
}
