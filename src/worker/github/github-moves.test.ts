import { describe, expect, it } from "vitest";
import type { LaneState } from "../db/lane-states";
import type { PullRequestAction, PullRequestEvent, PushEvent } from "./delivery";
import { type BranchState, decideGithubWrites } from "./github-moves";

const BRANCH_URL = "https://github.com/example-owner/example-repo/tree/lane/example-api";
const PR_URL = "https://github.com/example-owner/example-repo/pull/7";

const facts = {
  repo: { fullName: "example-owner/example-repo", name: "example-repo", url: "https://github.com/example-owner/example-repo" },
  branch: "lane/example-api",
  feature: "example",
  sha: "a".repeat(40),
  branchUrl: BRANCH_URL,
  itemIds: [],
};

const push = (sha = "a".repeat(40)): PushEvent => ({ kind: "push", ...facts, sha });

function pullRequest(action: PullRequestAction, fields: Partial<PullRequestEvent> = {}): PullRequestEvent {
  return { kind: "pull_request", ...facts, sha: "b".repeat(40), action, prUrl: PR_URL, title: "Add the example API", previousTitle: null, merged: false, ...fields };
}

const NOTHING: BranchState = { lane: null, task: null };

function state(laneState: LaneState, task: BranchState["task"], lane: Partial<NonNullable<BranchState["lane"]>> = {}): BranchState {
  return { lane: { state: laneState, prUrl: null, lastWipSha: null, ...lane }, task };
}

const inProgress = { status: "in_progress", prUrl: null } as const;
const prOpen = { status: "pr_open", prUrl: PR_URL } as const;
const done = { status: "done", prUrl: PR_URL } as const;
const cancelled = { status: "cancelled", prUrl: PR_URL } as const;

describe("what a push changes", () => {
  it("creates the lane and an in-progress task named after the branch on the first push, and starts the lane", () => {
    expect(decideGithubWrites(push(), NOTHING)).toEqual({
      writes: [
        { kind: "create_lane" },
        { kind: "create_task", title: "lane/example-api", chatUrl: BRANCH_URL },
        { kind: "lane_state", to: "running", from: ["new", "merged", "dropped"] },
        { kind: "wip", sha: "a".repeat(40), event: null },
      ],
      ignored: null,
    });
  });

  it("gives a lane a coordinator made but has no task yet one task, and starts it", () => {
    expect(decideGithubWrites(push(), state("new", null)).writes).toEqual([
      { kind: "create_task", title: "lane/example-api", chatUrl: BRANCH_URL },
      { kind: "lane_state", to: "running", from: ["new", "merged", "dropped"] },
      { kind: "wip", sha: "a".repeat(40), event: null },
    ]);
  });

  it("records a new head on a lane with its PR open as a PR update, once per head", () => {
    expect(decideGithubWrites(push("c".repeat(40)), state("running", prOpen, { lastWipSha: "a".repeat(40) })).writes).toEqual([
      { kind: "wip", sha: "c".repeat(40), event: "pr_updated" },
    ]);
    expect(decideGithubWrites(push("c".repeat(40)), state("running", prOpen, { lastWipSha: "c".repeat(40) })).writes).toEqual([]);
  });

  it("leaves a lane a bot paused or left idle in that state", () => {
    expect(decideGithubWrites(push(), state("idle", inProgress)).writes).toEqual([{ kind: "wip", sha: "a".repeat(40), event: null }]);
    expect(decideGithubWrites(push(), state("paused_usage_limit", inProgress)).writes).toEqual([{ kind: "wip", sha: "a".repeat(40), event: null }]);
  });

  it("restarts a lane that was closed while its task was still open", () => {
    expect(decideGithubWrites(push(), state("merged", inProgress)).writes).toEqual([
      { kind: "lane_state", to: "running", from: ["new", "merged", "dropped"] },
      { kind: "wip", sha: "a".repeat(40), event: null },
    ]);
  });

  it("never takes a done or cancelled task back, and says the task had ended", () => {
    expect(decideGithubWrites(push("c".repeat(40)), state("merged", done))).toEqual({ writes: [], ignored: "task_done" });
    expect(decideGithubWrites(push("c".repeat(40)), state("dropped", cancelled))).toEqual({ writes: [], ignored: "task_cancelled" });
  });
});

describe("what a pull request changes", () => {
  it("opens the PR on an in-progress task and takes the PR title and link for a task GitHub named", () => {
    expect(decideGithubWrites(pullRequest("opened"), state("running", inProgress)).writes).toEqual([
      { kind: "lane_pr_url", prUrl: PR_URL },
      { kind: "task_move", from: ["in_progress"], to: "pr_open", event: "pr_opened", prUrl: PR_URL, note: null },
      { kind: "adopt_pr", replacesTitles: ["lane/example-api"], title: "Add the example API", replacesChatUrl: BRANCH_URL, chatUrl: PR_URL },
      { kind: "wip", sha: "b".repeat(40), event: null },
    ]);
  });

  it("creates a missing lane with a task named after the PR, then opens the PR", () => {
    expect(decideGithubWrites(pullRequest("opened"), NOTHING).writes).toEqual([
      { kind: "create_lane" },
      { kind: "create_task", title: "Add the example API", chatUrl: PR_URL },
      { kind: "lane_state", to: "running", from: ["new", "merged", "dropped"] },
      { kind: "lane_pr_url", prUrl: PR_URL },
      { kind: "task_move", from: ["in_progress"], to: "pr_open", event: "pr_opened", prUrl: PR_URL, note: null },
      { kind: "wip", sha: "b".repeat(40), event: null },
    ]);
  });

  it("records a synchronize on an open PR as a PR update, and a new PR link on it as a retarget", () => {
    const synced = state("running", prOpen, { prUrl: PR_URL, lastWipSha: "a".repeat(40) });
    expect(decideGithubWrites(pullRequest("synchronize"), synced).writes).toContainEqual({ kind: "wip", sha: "b".repeat(40), event: "pr_updated" });

    const otherPr = "https://github.com/example-owner/example-repo/pull/8";
    expect(decideGithubWrites(pullRequest("opened", { prUrl: otherPr }), synced).writes).toContainEqual({ kind: "task_pr_url", prUrl: otherPr });
  });

  it("lets an edited title replace the old PR title as well as the branch name", () => {
    const edited = pullRequest("edited", { title: "New title", previousTitle: "Old title" });

    expect(decideGithubWrites(edited, state("running", prOpen, { prUrl: PR_URL, lastWipSha: "b".repeat(40) })).writes).toEqual([
      { kind: "adopt_pr", replacesTitles: ["lane/example-api", "Old title"], title: "New title", replacesChatUrl: BRANCH_URL, chatUrl: PR_URL },
    ]);
  });

  it("ignores an opened, synchronize or edited delivery that arrives after the task ended, and says how it ended", () => {
    for (const action of ["opened", "synchronize", "edited"] as const) {
      expect(decideGithubWrites(pullRequest(action), state("merged", done, { prUrl: PR_URL }))).toEqual({ writes: [], ignored: "task_done" });
      expect(decideGithubWrites(pullRequest(action), state("dropped", cancelled, { prUrl: PR_URL }))).toEqual({ writes: [], ignored: "task_cancelled" });
    }
  });

  it("never calls a closed or reopened delivery on an ended task ignored, even when it writes nothing", () => {
    const ended = state("merged", done, { prUrl: PR_URL, lastWipSha: "b".repeat(40) });

    expect(decideGithubWrites(pullRequest("closed", { merged: true }), ended)).toEqual({ writes: [], ignored: null });
    expect(decideGithubWrites(pullRequest("reopened"), ended).ignored).toBeNull();
  });

  it("finishes the task and merges the lane on a merged PR, whatever the lane state was", () => {
    const merged = pullRequest("closed", { merged: true });

    expect(decideGithubWrites(merged, state("running", prOpen, { prUrl: PR_URL })).writes).toEqual([
      { kind: "lane_state", to: "merged", from: ["new", "running", "paused_usage_limit", "idle", "dropped"] },
      { kind: "task_move", from: ["in_progress", "pr_open"], to: "done", event: "finished", prUrl: PR_URL, note: null },
    ]);
    expect(decideGithubWrites(merged, state("running", done, { prUrl: PR_URL })).writes).toEqual([
      { kind: "lane_state", to: "merged", from: ["new", "running", "paused_usage_limit", "idle", "dropped"] },
    ]);
    expect(decideGithubWrites(merged, state("merged", done, { prUrl: PR_URL })).writes).toEqual([]);
  });

  it("cancels the task and drops the lane on a PR closed without a merge, but never un-merges a lane", () => {
    const closed = pullRequest("closed", { merged: false });

    expect(decideGithubWrites(closed, state("idle", prOpen, { prUrl: PR_URL })).writes).toEqual([
      { kind: "lane_state", to: "dropped", from: ["new", "running", "paused_usage_limit", "idle"] },
      { kind: "task_move", from: ["in_progress", "pr_open"], to: "cancelled", event: "cancelled", prUrl: PR_URL, note: null },
    ]);
    expect(decideGithubWrites(closed, state("merged", done, { prUrl: PR_URL })).writes).toEqual([]);
  });

  it("takes a done or cancelled task back to PR open on reopen, and restarts its lane", () => {
    for (const [laneState, task] of [
      ["merged", done],
      ["dropped", cancelled],
    ] as const) {
      expect(decideGithubWrites(pullRequest("reopened"), state(laneState, task, { prUrl: PR_URL, lastWipSha: "b".repeat(40) })).writes).toEqual([
        { kind: "lane_state", to: "running", from: ["new", "merged", "dropped"] },
        { kind: "task_move", from: ["in_progress", "done", "cancelled"], to: "pr_open", event: "pr_opened", prUrl: PR_URL, note: "reopened" },
        { kind: "adopt_pr", replacesTitles: ["lane/example-api"], title: "Add the example API", replacesChatUrl: BRANCH_URL, chatUrl: PR_URL },
      ]);
    }
  });
});
