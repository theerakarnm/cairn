import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { LanesPage } from "../../worker/board/shape-lanes";
import { api } from "../api/client";
import { readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";
import { isUnauthorized } from "../board/use-board";

async function fetchLanes(): Promise<LanesPage> {
  return readJson(await api.api.lanes.$get());
}

const lanesQuery = queryOptions({
  queryKey: ["lanes"],
  queryFn: fetchLanes,
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
});

/** The lanes page, kept fresh like the board. A 401 sends the user back through the sign-in guard. */
export function useLanes() {
  const queryClient = useQueryClient();
  const query = useQuery(lanesQuery);
  const signedOut = isUnauthorized(query.error);

  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);

  return { ...query, signedOut };
}
