// The in-app page paths. Each segment is URL-encoded; a lane is addressed by its slug, or by its id when it has none.

type LaneKeyFacts = { id: string; slug: string | null };

export function projectPath(projectSlug: string) {
  return `/p/${encodeURIComponent(projectSlug)}`;
}

export function lanePath(projectSlug: string, lane: LaneKeyFacts) {
  return `${projectPath(projectSlug)}/l/${encodeURIComponent(lane.slug ?? lane.id)}`;
}

export function taskPath(projectSlug: string, lane: LaneKeyFacts, taskId: string) {
  return `${lanePath(projectSlug, lane)}/t/${encodeURIComponent(taskId)}`;
}
