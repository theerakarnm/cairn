import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Board } from "../../worker/board/shape-board";
import { api } from "../api/client";
import { ApiRequestError, readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";

async function fetchBoard(): Promise<Board> {
  return readJson(await api.api.board.$get());
}

const boardQuery = queryOptions({
  queryKey: ["board"],
  queryFn: fetchBoard,
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
});

export function isUnauthorized(error: unknown) {
  return error instanceof ApiRequestError && error.status === 401;
}

/** The board, kept fresh by polling and by refetching on focus. A 401 sends the user back through the sign-in guard. */
export function useBoard() {
  const queryClient = useQueryClient();
  const query = useQuery(boardQuery);
  const signedOut = isUnauthorized(query.error);

  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);

  return { ...query, signedOut };
}
