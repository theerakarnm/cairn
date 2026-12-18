type FlagFields = { flagReason: string | null; flagChatUrl: string | null; flagRaisedAt: number | null };

function flagView({ flagReason, flagChatUrl, flagRaisedAt }: FlagFields) {
  if (flagReason === null || flagChatUrl === null || flagRaisedAt === null) return null;
  return { reason: flagReason, chat_url: flagChatUrl, raised_at: flagRaisedAt };
}

type ProjectRow = { id: string; name: string; slug: string; repo: string | null; createdAt: number };

export function projectView(row: ProjectRow) {
  return { id: row.id, name: row.name, slug: row.slug, repo: row.repo, created_at: row.createdAt };
}

type BacklogItemRow = FlagFields & {
  id: string;
  projectId: string;
  title: string;
  column: string;
  chatUrl: string;
  movedAt: number;
  createdAt: number;
};

export function backlogItemView(row: BacklogItemRow) {
  return {
    id: row.id,
    project_id: row.projectId,
    title: row.title,
    column: row.column,
    chat_url: row.chatUrl,
    flag: flagView(row),
    moved_at: row.movedAt,
    created_at: row.createdAt,
  };
}

type LaneRow = {
  id: string;
  backlogItemId: string;
  projectId: string;
  name: string;
  createdAt: number;
  slug: string | null;
  repo: string | null;
  branch: string | null;
  worktreePath: string | null;
  state: string | null;
  stateAt: number | null;
  lastWipSha: string | null;
  lastWipAt: number | null;
  dirtyFiles: number | null;
  unpushedCommits: number | null;
  notes: string | null;
  model: string | null;
  effort: string | null;
  attempts: number | null;
  prUrl: string | null;
  worktreeDeletedAt: number | null;
};

export function laneView(row: LaneRow) {
  return {
    id: row.id,
    backlog_item_id: row.backlogItemId,
    project_id: row.projectId,
    name: row.name,
    slug: row.slug,
    repo: row.repo,
    branch: row.branch,
    worktree_path: row.worktreePath,
    state: row.state,
    state_at: row.stateAt,
    last_wip_sha: row.lastWipSha,
    last_wip_at: row.lastWipAt,
    dirty_files: row.dirtyFiles,
    unpushed_commits: row.unpushedCommits,
    notes: row.notes,
    model: row.model,
    effort: row.effort,
    attempts: row.attempts,
    pr_url: row.prUrl,
    worktree_deleted_at: row.worktreeDeletedAt,
    created_at: row.createdAt,
  };
}

type TaskRow = FlagFields & {
  id: string;
  laneId: string;
  projectId: string;
  title: string;
  status: string;
  prUrl: string | null;
  finishedAt: number | null;
  chatUrl: string;
  movedAt: number;
  createdAt: number;
};

export function taskView(row: TaskRow) {
  return {
    id: row.id,
    lane_id: row.laneId,
    project_id: row.projectId,
    title: row.title,
    status: row.status,
    pr_url: row.prUrl,
    finished_at: row.finishedAt,
    chat_url: row.chatUrl,
    flag: flagView(row),
    moved_at: row.movedAt,
    created_at: row.createdAt,
  };
}
