import type { LaneRef } from "../../worker/board/shape-project";

export function projectPath(projectSlug: string) {
  return `/p/${encodeURIComponent(projectSlug)}`;
}

/** A lane is addressed by its slug, or by its id when it has none. */
export function laneKey(lane: LaneRef) {
  return lane.slug ?? lane.id;
}

export function lanePath(projectSlug: string, lane: LaneRef) {
  return `${projectPath(projectSlug)}/l/${encodeURIComponent(laneKey(lane))}`;
}
