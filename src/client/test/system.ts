import type { DeletableLane, LanesPage, PausedLane, RunLogEntry, StaleLane } from "../../worker/board/shape-lanes";
import { answer } from "./fake-api";

const identity = (id: string) => ({ laneId: id, laneName: `lane-${id}`, projectName: `Project ${id}`, repo: `example/repo-${id}` });

export const pausedLane = (id: string, over: Partial<PausedLane> = {}): PausedLane => ({
  ...identity(id),
  lastCheckpointAt: null,
  firstNoteLine: null,
  resumeAfter: null,
  ...over,
});

export const deletableLane = (id: string, over: Partial<DeletableLane> = {}): DeletableLane => ({
  ...identity(id),
  worktreePath: `/work/example/${id}`,
  outcome: "merged",
  closedAt: 1_700_000_000_000,
  ...over,
});

export const staleLane = (id: string, over: Partial<StaleLane> = {}): StaleLane => ({
  ...identity(id),
  worktreePath: `/work/example/${id}`,
  state: "idle",
  reason: "unpushed_old",
  lastCheckpointAt: null,
  unpushedCommits: null,
  ...over,
});

export const runEntry = (id: string, over: Partial<RunLogEntry> = {}): RunLogEntry => ({
  id,
  laneId: id,
  laneName: `lane-${id}`,
  projectName: `Project ${id}`,
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_000_000 + 65 * 60_000,
  reason: "ended",
  status: "ended",
  model: null,
  attempt: null,
  ...over,
});

export function answerLanes(page: Partial<LanesPage>) {
  answer("GET /api/lanes", { banner: { kind: "free" }, paused: [], deletable: [], stale: [], runLog: [], ...page });
}
