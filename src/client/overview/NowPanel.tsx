import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OverviewPaused, OverviewRunning } from "../../worker/board/shape-overview";
import { formatClock } from "../lib/format-date";
import { Badge, agoText } from "../project/Badges";

function lockLeft(t: TFunction, leaseExpiresAt: number, now: number) {
  const minutes = Math.ceil((leaseExpiresAt - now) / 60_000);
  if (minutes < 1) return t("overview.lockLeft.now");
  if (minutes < 60) return t("overview.lockLeft.minutes", { n: minutes });
  return t("overview.lockLeft.hours", { n: Math.floor(minutes / 60) });
}

function RunningItem({ run, now }: { run: OverviewRunning; now: number }) {
  const { t } = useTranslation();
  return (
    <div className="em-now-item">
      <div className="em-now-head">
        <Badge tone="indigo">{t("laneState.running")}</Badge>
        <span className="em-caption em-muted">{t("overview.lockEnds", { time: formatClock(run.leaseExpiresAt), left: lockLeft(t, run.leaseExpiresAt, now) })}</span>
      </div>
      <Link to={run.path} className="em-heading-s em-thai">
        {run.laneName}
      </Link>
      <p className="em-caption em-subtle">
        {t("overview.runningMeta", {
          project: run.projectName,
          repo: run.repo ?? t("overview.noRepo"),
          model: run.model ?? "-",
          attempt: run.attempt ?? "-",
        })}
      </p>
    </div>
  );
}

function PausedItem({ lane, now }: { lane: OverviewPaused; now: number }) {
  const { t } = useTranslation();
  const checkpoint = lane.lastCheckpointAt === null ? t("overview.noCheckpoint") : t("overview.checkpointAge", { age: agoText(t, lane.lastCheckpointAt, now) });
  return (
    <div className="em-now-item">
      <div className="em-now-head">
        <Badge tone="warning">{t("overview.paused")}</Badge>
        <span className="em-caption em-muted">{lane.resumeAfter === null ? t("overview.resumeUnknown") : t("overview.resumeAt", { time: formatClock(lane.resumeAfter) })}</span>
      </div>
      <Link to={lane.path} className="em-heading-s em-thai">
        {lane.laneName}
      </Link>
      <p className="em-caption em-subtle">{t("overview.pausedMeta", { project: lane.projectName, repo: lane.repo ?? t("overview.noRepo"), checkpoint })}</p>
    </div>
  );
}

/** The lane holding the run lock and every lane stopped by the usage limit. */
export function NowPanel({ running, paused, now }: { running: OverviewRunning | null; paused: readonly OverviewPaused[]; now: number }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="overview-now-title" className="em-section em-now">
      <h2 id="overview-now-title" className="em-heading-m em-thai">
        {t("overview.nowTitle")}
      </h2>
      <div className="em-panel em-panel--sunken em-panel--now">
        {running === null && paused.length === 0 && <p className="em-caption em-muted">{t("overview.nothingRunning")}</p>}
        {running !== null && <RunningItem run={running} now={now} />}
        {paused.map((lane) => (
          <PausedItem key={lane.laneId} lane={lane} now={now} />
        ))}
        <Link to="/lanes" className="em-caption em-muted">
          {t("overview.allRuns")}
        </Link>
      </div>
    </section>
  );
}
