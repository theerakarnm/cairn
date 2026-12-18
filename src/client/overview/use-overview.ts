import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { OverviewResponse } from "../../worker/board/shape-overview";
import { api } from "../api/client";
import { isUnauthorized, readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";

async function fetchOverview(): Promise<OverviewResponse> {
  return readJson(await api.api.overview.$get());
}

const overviewQuery = queryOptions({
  queryKey: ["overview"],
  queryFn: fetchOverview,
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
});

/** The overview, kept fresh by polling and by refetching on focus. A 401 sends the user back through the sign-in guard. */
export function useOverview() {
  const queryClient = useQueryClient();
  const query = useQuery(overviewQuery);
  const signedOut = isUnauthorized(query.error);

  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);

  return { ...query, signedOut };
}
