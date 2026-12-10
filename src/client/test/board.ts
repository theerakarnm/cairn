import type { BacklogCard, Board, DoneEntry, FlaggedCard, ProjectRow, TaskCard } from "../../worker/board/shape-board";
import { answer } from "./fake-api";

export const backlogCard = (id: string, over: Partial<BacklogCard> = {}): BacklogCard => ({
  id,
  title: `Idea ${id}`,
  chatUrl: `https://chat.example.com/${id}`,
  isFlagged: false,
  ...over,
});

export const taskCard = (id: string, over: Partial<TaskCard> = {}): TaskCard => ({
  id,
  title: `Task ${id}`,
  backlogTitle: `Group ${id}`,
  laneName: `lane-${id}`,
  chatUrl: `https://chat.example.com/${id}`,
  prUrl: null,
  isFlagged: false,
  worktreePath: null,
  checkpointAt: null,
  ...over,
});

export const projectRow = (id: string, over: Partial<ProjectRow> = {}): ProjectRow => ({
  id,
  name: `Project ${id}`,
  queue: [],
  spec: [],
  inProgress: [],
  prOpen: [],
  ...over,
});

export const doneEntry = (id: string, over: Partial<DoneEntry> = {}): DoneEntry => ({
  id,
  title: `Done ${id}`,
  projectName: "Project one",
  backlogTitle: `Group ${id}`,
  laneName: `lane-${id}`,
  status: "done",
  finishedAt: 1_700_000_000_000,
  chatUrl: `https://chat.example.com/${id}`,
  prUrl: null,
  ...over,
});

export const flaggedTask = (id: string, over: Partial<Extract<FlaggedCard, { kind: "task" }>> = {}): FlaggedCard => ({
  kind: "task",
  id,
  title: `Flagged ${id}`,
  projectName: "Project one",
  status: "in_progress",
  laneName: `lane-${id}`,
  chatUrl: `https://chat.example.com/${id}`,
  reason: `Reason ${id}`,
  flagChatUrl: `https://chat.example.com/desk-${id}`,
  ...over,
});

export function answerBoard(board: Partial<Board>) {
  answer("GET /api/board", { projects: [], flagged: [], done: [], doneTotal: board.done?.length ?? 0, ...board });
}
