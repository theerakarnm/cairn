import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { LanePage, ProjectPage, TaskPage } from "../../worker/board/shape-project";
import { api } from "../api/client";
import { readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";
import { isUnauthorized } from "../board/use-board";

// The client does not encode path params, and a lane key may be any id.
async function fetchProjectPage(projectSlug: string): Promise<ProjectPage> {
  return readJson(await api.api.projects[":project"].$get({ param: { project: encodeURIComponent(projectSlug) } }));
}

async function fetchLanePage(projectSlug: string, laneKey: string): Promise<LanePage> {
  const param = { project: encodeURIComponent(projectSlug), lane: encodeURIComponent(laneKey) };
  return readJson(await api.api.projects[":project"].lanes[":lane"].$get({ param }));
}

async function fetchTaskPage(projectSlug: string, laneKey: string, taskId: string): Promise<TaskPage> {
  const param = { project: encodeURIComponent(projectSlug), lane: encodeURIComponent(laneKey), task: encodeURIComponent(taskId) };
  return readJson(await api.api.projects[":project"].lanes[":lane"].tasks[":task"].$get({ param }));
}

/** Kept fresh like the board. */
const POLLING = { refetchInterval: 30_000, refetchIntervalInBackground: false } as const;

/** A 401 sends the user back through the sign-in guard. */
function useSignedOut(error: unknown) {
  const queryClient = useQueryClient();
  const signedOut = isUnauthorized(error);
  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);
  return signedOut;
}

export function useProjectPage(projectSlug: string) {
  const query = useQuery({ queryKey: ["project", projectSlug], queryFn: () => fetchProjectPage(projectSlug), ...POLLING });
  return { ...query, signedOut: useSignedOut(query.error) };
}

export function useLanePage(projectSlug: string, laneKey: string) {
  const query = useQuery({ queryKey: ["lane", projectSlug, laneKey], queryFn: () => fetchLanePage(projectSlug, laneKey), ...POLLING });
  return { ...query, signedOut: useSignedOut(query.error) };
}

export function useTaskPage(projectSlug: string, laneKey: string, taskId: string) {
  const query = useQuery({ queryKey: ["task", projectSlug, laneKey, taskId], queryFn: () => fetchTaskPage(projectSlug, laneKey, taskId), ...POLLING });
  return { ...query, signedOut: useSignedOut(query.error) };
}
