import type { Feature, LanePage, LanePageTask, LaneSummary, ProjectPage, TaskPage } from "../../worker/board/shape-project";
import { answer } from "./fake-api";

export const laneSummary = (id: string, over: Partial<LaneSummary> = {}): LaneSummary => ({
  id,
  slug: `lane-${id}`,
  name: `Lane ${id}`,
  state: "running",
  isWaiting: false,
  isStale: false,
  tasksDone: 0,
  tasksTotal: 0,
  ...over,
});

export const feature = (id: string, over: Partial<Feature> = {}): Feature => ({
  id,
  title: `Feature ${id}`,
  column: "spec",
  isWaiting: false,
  hasStale: false,
  isDone: false,
  closedLanes: 0,
  lanes: [],
  ...over,
});

export const projectPage = (over: Partial<ProjectPage> = {}): ProjectPage => ({
  project: { id: "p1", name: "Khon", slug: "khon" },
  repos: ["example/khon"],
  counts: { queue: 2, spec: 10, inProgress: 3, prOpen: 1 },
  lastActivityAt: null,
  waiting: [],
  features: [],
  unfiledLanes: [],
  ...over,
});

export const laneTask = (id: string, over: Partial<LanePageTask> = {}): LanePageTask => ({
  id,
  title: `Task ${id}`,
  status: "in_progress",
  prUrl: null,
  isFlagged: false,
  checklist: { done: 0, total: 0 },
  ...over,
});

export const lanePage = (over: Partial<LanePage> = {}, lane: Partial<LanePage["lane"]> = {}): LanePage => ({
  project: { name: "Khon", slug: "khon" },
  feature: { id: "f1", title: "Detector hardening" },
  lane: {
    id: "l1",
    slug: "h-2",
    name: "Merge approved detector branches",
    state: "running",
    repo: "example-khon",
    branch: "lane/h-2",
    worktreePath: "~/wt/example-khon/h-2",
    prUrl: null,
    model: "example-model",
    effort: "high",
    attempts: 4,
    lastWipAt: null,
    dirtyFiles: 2,
    unpushedCommits: 1,
    notes: null,
    isWaiting: false,
    isStale: false,
    ...lane,
  },
  tasks: [],
  ...over,
});

export const taskPage = (over: Partial<TaskPage> = {}, task: Partial<TaskPage["task"]> = {}): TaskPage => ({
  project: { id: "p1", name: "Khon", slug: "khon" },
  feature: { id: "f1", title: "Detector hardening" },
  lane: { id: "l1", slug: "h-2", name: "Merge approved detector branches" },
  repo: "example/khon",
  task: {
    id: "t1",
    title: "Set the CI secret",
    status: "in_progress",
    description: null,
    prUrl: null,
    chatUrl: "https://chat.example.com/thread/1",
    isFlagged: false,
    flag: null,
    createdAt: 1_700_000_000_000,
    finishedAt: null,
    ...task,
  },
  checklist: [],
  timeline: [{ kind: "created", at: 1_700_000_000_000, actorRole: "coordinator" }],
  ...over,
});

export function answerProject(page: ProjectPage) {
  answer("GET /api/projects/:project", page);
}

export function answerLane(page: LanePage) {
  answer("GET /api/projects/:project/lanes/:lane", page);
}

export function answerTask(page: TaskPage) {
  answer("GET /api/projects/:project/lanes/:lane/tasks/:task", page);
}
