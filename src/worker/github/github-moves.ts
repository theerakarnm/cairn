import type { LaneState } from "../db/lane-states";
import type { TaskEventKind, TaskStatus } from "../db/task-moves";
import type { BranchEvent, PullRequestEvent, PushEvent } from "./delivery";

/** What a decision reads: the branch's lane and that lane's latest task, as stored now. Null when there is none yet. */
export type BranchState = {
  lane: { state: LaneState | null; prUrl: string | null; lastWipSha: string | null } | null;
  task: { status: TaskStatus; prUrl: string | null } | null;
};

/**
 * One change to the branch's lane or its latest task. The writer applies each one only while its `from` still
 * holds, so a delivery that raced another one changes nothing instead of moving a task the wrong way.
 * A lane with no state counts as `new`.
 */
export type GithubWrite =
  | { kind: "create_lane" }
  | { kind: "create_task"; title: string; chatUrl: string }
  | { kind: "lane_state"; to: "running" | "merged" | "dropped"; from: readonly LaneState[] }
  | { kind: "lane_pr_url"; prUrl: string }
  /** The pushed head; `event` is written once per new head, on a task with its PR open. */
  | { kind: "wip"; sha: string; event: "pr_updated" | null }
  | { kind: "task_move"; from: readonly TaskStatus[]; to: TaskStatus; event: TaskEventKind; prUrl: string | null; note: string | null }
  /** The PR of a task that is already PR open changed; writes `pr_updated`. */
  | { kind: "task_pr_url"; prUrl: string }
  /** Takes the PR title and link for a task whose title and link GitHub set, never ones a bot wrote. */
  | { kind: "adopt_pr"; replacesTitles: readonly string[]; title: string; replacesChatUrl: string; chatUrl: string };

/** Why a delivery writes nothing: the branch's latest task has already ended. */
export type EndedTaskReason = "task_done" | "task_cancelled";

/** The writes for one event, or none with the reason when the event is ignored. */
export type GithubDecision = { writes: GithubWrite[]; ignored: EndedTaskReason | null };

type LaneStateWrite = Extract<GithubWrite, { kind: "lane_state" }>;
type TaskMoveWrite = Extract<GithubWrite, { kind: "task_move" }>;

/** A lane GitHub may (re)start: one never run, or one closed while its task was still open. */
const STARTABLE: readonly LaneState[] = ["new", "merged", "dropped"];
const OPEN_LANE: readonly LaneState[] = ["new", "running", "paused_usage_limit", "idle"];
const NOT_MERGED: readonly LaneState[] = [...OPEN_LANE, "dropped"];
const OPEN_TASK: readonly TaskStatus[] = ["in_progress", "pr_open"];
/** Reopen is the only GitHub move that takes a task back from done or cancelled. */
const REOPENABLE: readonly TaskStatus[] = ["in_progress", "done", "cancelled"];

const laneState = ({ lane }: BranchState): LaneState => lane?.state ?? "new";
/** A missing task is created in progress by the writes before the move. */
const taskStatus = ({ task }: BranchState): TaskStatus => task?.status ?? "in_progress";

function ensureLaneAndTask(current: BranchState, title: string, chatUrl: string): GithubWrite[] {
  const task: GithubWrite = { kind: "create_task", title, chatUrl };
  if (current.lane === null) return [{ kind: "create_lane" }, task];
  return current.task === null ? [task] : [];
}

function startLane(current: BranchState): GithubWrite[] {
  return STARTABLE.includes(laneState(current)) ? [{ kind: "lane_state", to: "running", from: STARTABLE }] : [];
}

function lanePrUrl(current: BranchState, prUrl: string): GithubWrite[] {
  return current.lane?.prUrl === prUrl ? [] : [{ kind: "lane_pr_url", prUrl }];
}

function wip(current: BranchState, sha: string, event: "pr_updated" | null): GithubWrite[] {
  return current.lane?.lastWipSha === sha ? [] : [{ kind: "wip", sha, event }];
}

function pushWrites(event: PushEvent, current: BranchState): GithubWrite[] {
  const status = taskStatus(current);
  return [
    ...ensureLaneAndTask(current, event.branch, event.branchUrl),
    ...startLane(current),
    ...wip(current, event.sha, status === "pr_open" ? "pr_updated" : null),
  ];
}

function toPrOpen(event: PullRequestEvent, current: BranchState, from: readonly TaskStatus[]): GithubWrite[] {
  const status = taskStatus(current);
  if (from.includes(status)) {
    const note = event.action === "reopened" ? "reopened" : null;
    return [{ kind: "task_move", from, to: "pr_open", event: "pr_opened", prUrl: event.prUrl, note }];
  }
  return status === "pr_open" && current.task?.prUrl !== event.prUrl ? [{ kind: "task_pr_url", prUrl: event.prUrl }] : [];
}

function adoptPr(event: PullRequestEvent, current: BranchState): GithubWrite[] {
  if (current.task === null) return [];
  const replacesTitles = event.previousTitle === null ? [event.branch] : [event.branch, event.previousTitle];
  return [{ kind: "adopt_pr", replacesTitles, title: event.title, replacesChatUrl: event.branchUrl, chatUrl: event.prUrl }];
}

/** Opened, synchronize and edited say the PR is open; reopened also takes an ended task back. */
function openWrites(event: PullRequestEvent, current: BranchState): GithubWrite[] {
  const from: readonly TaskStatus[] = event.action === "reopened" ? REOPENABLE : ["in_progress"];
  const status = taskStatus(current);
  const announce = event.action === "synchronize" && status === "pr_open" ? "pr_updated" : null;
  return [
    ...ensureLaneAndTask(current, event.title, event.prUrl),
    ...startLane(current),
    ...lanePrUrl(current, event.prUrl),
    ...toPrOpen(event, current, from),
    ...adoptPr(event, current),
    ...wip(current, event.sha, announce),
  ];
}

/** A merged PR is merged whatever branch it went into; a closed one that was not merged drops the lane. */
function closedWrites(event: PullRequestEvent, current: BranchState): GithubWrite[] {
  const lane: LaneStateWrite = event.merged
    ? { kind: "lane_state", to: "merged", from: NOT_MERGED }
    : { kind: "lane_state", to: "dropped", from: OPEN_LANE };
  const task: TaskMoveWrite = event.merged
    ? { kind: "task_move", from: OPEN_TASK, to: "done", event: "finished", prUrl: event.prUrl, note: null }
    : { kind: "task_move", from: OPEN_TASK, to: "cancelled", event: "cancelled", prUrl: event.prUrl, note: null };
  return [
    ...ensureLaneAndTask(current, event.title, event.prUrl),
    ...lanePrUrl(current, event.prUrl),
    ...(lane.from.includes(laneState(current)) ? [lane] : []),
    ...(OPEN_TASK.includes(taskStatus(current)) ? [task] : []),
  ];
}

/**
 * A push, or a PR opened, synchronized or edited, on a branch whose task has ended: a late or repeated delivery, or new
 * work on a finished branch. It never takes the task back; only reopened does, and closed still closes the lane.
 */
function endedTaskReason(event: BranchEvent, { task }: BranchState): EndedTaskReason | null {
  if (event.kind === "pull_request" && (event.action === "reopened" || event.action === "closed")) return null;
  if (task?.status === "done") return "task_done";
  return task?.status === "cancelled" ? "task_cancelled" : null;
}

/** What one branch event changes, given the branch's current lane and task. Pure: no database, no clock. */
export function decideGithubWrites(event: BranchEvent, current: BranchState): GithubDecision {
  const ignored = endedTaskReason(event, current);
  if (ignored !== null) return { writes: [], ignored };
  if (event.kind === "push") return { writes: pushWrites(event, current), ignored: null };
  return { writes: event.action === "closed" ? closedWrites(event, current) : openWrites(event, current), ignored: null };
}
