import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OverviewProject } from "../../worker/board/shape-overview";
import { Badge, agoText } from "../project/Badges";
import { needsAttention } from "./filter-state";

const NUMBER_COLUMNS = ["queue", "spec", "doing", "pr"] as const;

function Count({ value }: { value: number }) {
  return <span className={`em-data ${value === 0 ? "em-subtle" : ""}`}>{value}</span>;
}

function Attention({ project }: { project: OverviewProject }) {
  const { t } = useTranslation();
  if (!needsAttention(project)) return <span className="em-caption em-subtle">{t("overview.quiet")}</span>;
  return (
    <div className="em-row em-row--tight">
      {project.flagCount > 0 && (
        <span className="em-signal">
          <span className="em-dot" aria-hidden="true" />
          {t("overview.flagCount", { count: project.flagCount })}
        </span>
      )}
      {project.hasPaused && <Badge tone="warning">{t("overview.paused")}</Badge>}
      {project.hasStale && <Badge tone="danger">{t("overview.stale")}</Badge>}
    </div>
  );
}

function Row({ project, now }: { project: OverviewProject; now: number }) {
  const { t } = useTranslation();
  const last = project.isRunning ? t("overview.runningNow") : project.lastActivityAt === null ? t("overview.noActivity") : agoText(t, project.lastActivityAt, now);
  return (
    <tr className={needsAttention(project) ? "em-row--hot" : undefined}>
      <th scope="row">
        <Link to={project.path} className="em-project-name">
          {project.name}
        </Link>
      </th>
      <td>
        <span className="em-data em-muted">{project.repos.length === 0 ? t("overview.noRepo") : project.repos.join(", ")}</span>
      </td>
      {NUMBER_COLUMNS.map((column) => (
        <td key={column}>
          <Count value={project.counts[column]} />
        </td>
      ))}
      <td>
        <Attention project={project} />
      </td>
      <td>
        <span className="em-caption em-muted">{last}</span>
      </td>
    </tr>
  );
}

/** The desktop project table. */
export function ProjectTable({ projects, now }: { projects: readonly OverviewProject[]; now: number }) {
  const { t } = useTranslation();
  return (
    <div className="em-table-wrap">
      <table className="em-table">
        <thead>
          <tr>
            <th scope="col">{t("overview.columns.project")}</th>
            <th scope="col">{t("overview.columns.repo")}</th>
            <th scope="col">{t("overview.columns.queue")}</th>
            <th scope="col">{t("overview.columns.spec")}</th>
            <th scope="col">{t("overview.columns.doing")}</th>
            <th scope="col">{t("overview.columns.pr")}</th>
            <th scope="col">{t("overview.columns.attention")}</th>
            <th scope="col">{t("overview.columns.last")}</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => (
            <Row key={project.slug} project={project} now={now} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
