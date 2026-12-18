import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { LanesPage, RunLogEntry, StaleLane } from "../../worker/board/shape-lanes";
import { formatClock } from "../lib/format-date";
import { useNow } from "../lib/use-now";
import { WAITING_LINK } from "../overview/waiting-anchor";
import { agoText, Badge } from "../project/Badges";
import { LockPanel } from "./LockPanel";

type Tone = "neutral" | "positive" | "warning" | "danger";

const STALE_REASONS = { run_expired: "system.stale.reason.run_expired", unpushed_old: "system.stale.reason.unpushed_old" } as const satisfies Record<StaleLane["reason"], string>;
const OUTCOMES = { merged: "system.deletable.outcome.merged", dropped: "system.deletable.outcome.dropped" } as const;

function RunResult({ run }: { run: RunLogEntry }) {
  const { t } = useTranslation();
  if (run.status === "running") return <Badge tone="positive">{t("system.runs.result.running")}</Badge>;
  if (run.status === "stale") return <Badge tone="danger">{t("system.runs.result.stale")}</Badge>;
  const result = {
    paused_usage_limit: { label: "system.runs.result.paused_usage_limit", tone: "warning" },
    merged: { label: "system.runs.result.merged", tone: "positive" },
    dropped: { label: "system.runs.result.dropped", tone: "neutral" },
    superseded: { label: "system.runs.result.superseded", tone: "neutral" },
    ended: { label: "system.runs.result.ended", tone: "neutral" },
  } as const satisfies Record<string, { label: string; tone: Tone }>;
  const { label, tone } = result[run.reason ?? "ended"];
  return <Badge tone={tone}>{t(label)}</Badge>;
}

/** "1h 05m"; an open run has no end, so it has no duration. */
function duration(run: RunLogEntry) {
  if (run.endedAt === null) return "-";
  const minutes = Math.max(0, Math.floor((run.endedAt - run.startedAt) / 60_000));
  if (minutes < 1) return "<1m";
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function Block({ id, title, count, note, children }: { id: string; title: string; count?: number; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="em-table-block">
      <div className="em-row">
        <h2 id={id} className="em-heading-s em-thai">
          {title}
        </h2>
        {count !== undefined && <span className="em-badge em-badge--neutral">{count}</span>}
        {note !== undefined && <span className="em-caption em-subtle">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function Table({ labelledBy, heads, children }: { labelledBy: string; heads: string[]; children: ReactNode }) {
  return (
    <div className="em-table-wrap">
      <table className="em-table em-table--plain em-table--stack" aria-labelledby={labelledBy}>
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Paused({ page }: { page: LanesPage }) {
  const { t } = useTranslation();
  const cols = [t("system.cols.lane"), t("system.cols.project"), t("system.paused.resume")];
  return (
    <Block id="system-paused" title={t("system.paused.title")} count={page.paused.length}>
      {page.paused.length === 0 ? (
        <p className="em-empty">{t("system.paused.empty")}</p>
      ) : (
        <Table labelledBy="system-paused" heads={cols}>
          {page.paused.map((lane) => (
            <tr key={lane.laneId}>
              <th scope="row" data-label={cols[0]}>
                {lane.laneName}
              </th>
              <td data-label={cols[1]}>{lane.projectName}</td>
              <td data-label={cols[2]}>{lane.resumeAfter === null ? t("system.paused.resumeUnknown") : t("system.paused.resumeAt", { time: formatClock(lane.resumeAfter) })}</td>
            </tr>
          ))}
        </Table>
      )}
    </Block>
  );
}

function Stale({ page, now }: { page: LanesPage; now: number }) {
  const { t } = useTranslation();
  const cols = [t("system.cols.lane"), t("system.cols.project"), t("system.stale.checkpoint")];
  return (
    <Block id="system-stale" title={t("system.stale.title")} count={page.stale.length}>
      {page.stale.length === 0 ? (
        <p className="em-empty">{t("system.stale.empty")}</p>
      ) : (
        <Table labelledBy="system-stale" heads={cols}>
          {page.stale.map((lane) => (
            <tr key={lane.laneId}>
              <th scope="row" data-label={cols[0]}>
                {lane.laneName}
                <span className="em-caption em-subtle em-cell-note">
                  {t(STALE_REASONS[lane.reason])}
                  {lane.unpushedCommits !== null && ` · ${t("system.stale.unpushed", { count: lane.unpushedCommits })}`}
                </span>
              </th>
              <td data-label={cols[1]}>{lane.projectName}</td>
              <td data-label={cols[2]}>{lane.lastCheckpointAt === null ? t("system.stale.noCheckpoint") : agoText(t, lane.lastCheckpointAt, now)}</td>
            </tr>
          ))}
        </Table>
      )}
    </Block>
  );
}

function Deletable({ page, now }: { page: LanesPage; now: number }) {
  const { t } = useTranslation();
  const cols = [t("system.deletable.path"), t("system.cols.lane"), t("system.cols.project"), t("system.deletable.closed")];
  return (
    <Block id="system-deletable" title={t("system.deletable.title")} note={t("system.deletable.note")}>
      {page.deletable.length === 0 ? (
        <p className="em-empty">{t("system.deletable.empty")}</p>
      ) : (
        <Table labelledBy="system-deletable" heads={cols}>
          {page.deletable.map((lane) => (
            <tr key={lane.laneId}>
              <td data-label={cols[0]}>
                <span className="em-data">{lane.worktreePath}</span>
              </td>
              <td data-label={cols[1]}>{lane.laneName}</td>
              <td data-label={cols[2]}>{lane.projectName}</td>
              <td data-label={cols[3]}>
                {t(OUTCOMES[lane.outcome])} {agoText(t, lane.closedAt, now)}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Block>
  );
}

function Runs({ page }: { page: LanesPage }) {
  const { t } = useTranslation();
  const cols = [t("system.runs.time"), t("system.cols.lane"), t("system.cols.project"), t("system.runs.duration"), t("system.runs.resultCol")];
  return (
    <Block id="system-runs" title={t("system.runs.title")}>
      {page.runLog.length === 0 ? (
        <p className="em-empty">{t("system.runs.empty")}</p>
      ) : (
        <Table labelledBy="system-runs" heads={cols}>
          {page.runLog.map((run) => (
            <tr key={run.id}>
              <td data-label={cols[0]}>
                <span className="em-data">{run.endedAt === null ? formatClock(run.startedAt) : `${formatClock(run.startedAt)} - ${formatClock(run.endedAt)}`}</span>
              </td>
              <th scope="row" data-label={cols[1]}>
                {run.laneName}
              </th>
              <td data-label={cols[2]}>{run.projectName}</td>
              <td data-label={cols[3]}>
                <span className="em-data">{duration(run)}</span>
              </td>
              <td data-label={cols[4]}>
                <RunResult run={run} />
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Block>
  );
}

/** The run lock, a link to what waits on the owner, then the paused, stale, deletable and run log tables. */
export function SystemView({ page }: { page: LanesPage }) {
  const { t } = useTranslation();
  const now = useNow();
  return (
    <>
      <div className="em-title">
        <h1 className="em-heading-l em-heading-page">{t("system.title")}</h1>
        <p className="em-muted em-subtitle">
          {t("system.subtitle")}{" "}
          <Link to={WAITING_LINK} className="em-link em-tap">
            {t("system.waitingLink")}
          </Link>
        </p>
      </div>
      <div className="em-system">
        <LockPanel banner={page.banner} pausedCount={page.paused.length} now={now} />
        <div className="em-tables">
          <Paused page={page} />
          <Stale page={page} now={now} />
        </div>
        <Deletable page={page} now={now} />
        <Runs page={page} />
      </div>
    </>
  );
}
