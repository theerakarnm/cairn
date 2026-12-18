import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { LaneState } from "../../worker/db/lane-states";
import type { TaskStatus } from "../../worker/db/task-moves";
import type { LaneRef } from "../../worker/board/shape-project";
import { formatAge } from "../lib/format-date";

type Tone = "neutral" | "indigo" | "positive" | "warning" | "danger";

const LANE_STATES = {
  new: { label: "laneState.new", tone: "neutral" },
  running: { label: "laneState.running", tone: "indigo" },
  paused_usage_limit: { label: "laneState.paused_usage_limit", tone: "warning" },
  idle: { label: "laneState.idle", tone: "neutral" },
  merged: { label: "laneState.merged", tone: "positive" },
  dropped: { label: "laneState.dropped", tone: "neutral" },
} as const satisfies Record<LaneState, { label: string; tone: Tone }>;

const UNKNOWN_STATE = { label: "laneState.unknown", tone: "neutral" } as const;

const TASK_STATUSES = {
  in_progress: { label: "taskState.in_progress", tone: "neutral" },
  pr_open: { label: "taskState.pr_open", tone: "indigo" },
  done: { label: "taskState.done", tone: "positive" },
  cancelled: { label: "taskState.cancelled", tone: "neutral" },
} as const satisfies Record<TaskStatus, { label: string; tone: Tone }>;

const AGO = {
  now: "projectShell.ago.now",
  minutes: "projectShell.ago.minutes",
  hours: "projectShell.ago.hours",
  days: "projectShell.ago.days",
} as const;

/** "5 minutes ago" for any time on these pages. */
export function agoText(t: TFunction, epochMs: number, now: number) {
  const { unit, count } = formatAge(epochMs, now);
  return t(AGO[unit], { n: count });
}

export function Badge({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className={`em-badge em-badge--${tone}`}>
      <span className="em-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

/** The danger badge for a lane that stopped without finishing; `short` drops "lane" where the row already says it. */
export function StaleBadge({ short = false }: { short?: boolean }) {
  const { t } = useTranslation();
  return <Badge tone="danger">{t(short ? "projectShell.staleShort" : "projectShell.stale")}</Badge>;
}

/** A word as well as a colour, so "waiting" reads the same without colour vision. */
export function WaitingPill() {
  const { t } = useTranslation();
  return (
    <span className="em-signal">
      <span className="em-dot" aria-hidden="true" />
      {t("projectShell.waiting")}
    </span>
  );
}

export function LaneStateBadge({ state }: { state: LaneState | null }) {
  const { t } = useTranslation();
  const { label, tone } = state === null ? UNKNOWN_STATE : LANE_STATES[state];
  return <Badge tone={tone}>{t(label)}</Badge>;
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const { t } = useTranslation();
  const { label, tone } = TASK_STATUSES[status];
  return <Badge tone={tone}>{t(label)}</Badge>;
}

/** The lane's slug; a lane without one shows its id and says it has no identity. */
export function LaneKeyLabel({ lane }: { lane: LaneRef }) {
  const { t } = useTranslation();
  if (lane.slug !== null) return <span className="em-data em-subtle">{lane.slug}</span>;
  return (
    <span className="em-lane-key-unidentified">
      <span className="em-data em-subtle">{lane.id}</span>
      <span className="em-caption em-subtle">{t("projectShell.unidentified")}</span>
    </span>
  );
}

/** Decoration only: the count next to it carries the meaning. */
export function ProgressBar({ done, total, isComplete = false }: { done: number; total: number; isComplete?: boolean }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <span className="em-bar" aria-hidden="true">
      <span className={`em-bar-fill ${isComplete ? "em-bar-fill--complete" : ""}`} style={{ width: `${percent}%` }} />
    </span>
  );
}
