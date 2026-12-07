import type { ItemDetail, TaskDetail } from "../../worker/db/card-detail";
import { answer } from "./fake-api";

export const itemDetail = (id: string, over: Partial<ItemDetail> = {}): ItemDetail => ({
  id,
  projectName: "Project one",
  title: `Item ${id}`,
  column: "queue",
  spec: null,
  chatUrl: `https://chat.example.com/${id}`,
  flag: null,
  laneNames: [],
  createdAt: 1_700_000_000_000,
  movedAt: 1_700_000_000_000,
  ...over,
});

export const taskDetail = (id: string, over: Partial<TaskDetail> = {}): TaskDetail => ({
  id,
  projectName: "Project one",
  title: `Task ${id}`,
  status: "in_progress",
  laneName: `lane-${id}`,
  parent: { id: `parent-${id}`, title: `Group ${id}`, spec: null },
  chatUrl: `https://chat.example.com/${id}`,
  prUrl: null,
  flag: null,
  createdAt: 1_700_000_000_000,
  movedAt: 1_700_000_000_000,
  finishedAt: null,
  ...over,
});

export function answerItemDetail(detail: ItemDetail) {
  answer("GET /api/items/:id", detail);
}

export function answerTaskDetail(detail: TaskDetail) {
  answer("GET /api/tasks/:id", detail);
}
