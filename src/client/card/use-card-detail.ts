import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ItemDetail, TaskDetail } from "../../worker/db/card-detail";
import { api } from "../api/client";
import { ApiRequestError, readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";

async function fetchItem(id: string): Promise<ItemDetail> {
  return readJson(await api.api.items[":id"].$get({ param: { id } }));
}

async function fetchTask(id: string): Promise<TaskDetail> {
  return readJson(await api.api.tasks[":id"].$get({ param: { id } }));
}

function isStatus(error: unknown, status: number) {
  return error instanceof ApiRequestError && error.status === status;
}

/** One card's detail. A 404 is an answer, not a failure; a 401 invalidates `me`, so the sign-in guard takes over. */
function useDetail<T>(queryKey: readonly unknown[], fetchDetail: (id: string) => Promise<T>, id: string) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey, queryFn: () => fetchDetail(id) });
  const signedOut = isStatus(query.error, 401);

  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);

  return { ...query, signedOut, notFound: isStatus(query.error, 404) };
}

export function useItemDetail(id: string) {
  return useDetail(["card", "item", id], fetchItem, id);
}

export function useTaskDetail(id: string) {
  return useDetail(["card", "task", id], fetchTask, id);
}
