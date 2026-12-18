import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { SettingsProject } from "../../shared/schemas/project-repo";
import type { IssueWriterTokenInput, IssueWriterTokenResult, WriterTokenList, WriterTokenView } from "../../shared/schemas/writer-tokens";
import { api } from "../api/client";
import { isUnauthorized, readJson } from "../api/request-error";
import { meQuery } from "../auth/use-me";

async function fetchWriterTokens(): Promise<WriterTokenList> {
  return readJson(await api.api.settings.tokens.$get());
}

const writerTokensQuery = queryOptions({ queryKey: ["settings", "tokens"], queryFn: fetchWriterTokens });

/** The owner's writer tokens and every project, for the picker and the repo list. A 401 sends the user back through the sign-in guard. */
export function useWriterTokens() {
  const queryClient = useQueryClient();
  const query = useQuery(writerTokensQuery);
  const signedOut = isUnauthorized(query.error);

  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
  }, [signedOut, queryClient]);

  return { ...query, signedOut };
}

// On settled, not on success: a 404 or 409 means the list on screen is stale, so it is fetched again either way.
function useRefreshTokens() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: writerTokensQuery.queryKey });
}

/** Issues a token. The answer holds the plain token, so the mutation is dropped from the cache as soon as nothing watches it. */
export function useIssueWriterToken() {
  const refresh = useRefreshTokens();
  return useMutation({
    mutationFn: async (input: IssueWriterTokenInput): Promise<IssueWriterTokenResult> => readJson(await api.api.settings.tokens.$post({ json: input })),
    gcTime: 0,
    onSettled: refresh,
  });
}

/** Replaces all the projects of a coordinator or engineer token. */
export function useSetWriterTokenProjects() {
  const refresh = useRefreshTokens();
  return useMutation({
    mutationFn: async ({ id, projectIds }: { id: string; projectIds: string[] }): Promise<WriterTokenView> =>
      readJson(await api.api.settings.tokens[":id"].projects.$put({ param: { id }, json: { projectIds } })),
    onSettled: refresh,
  });
}

export function useRevokeWriterToken() {
  const refresh = useRefreshTokens();
  return useMutation({
    mutationFn: async (id: string): Promise<WriterTokenView> => readJson(await api.api.settings.tokens[":id"].revoke.$post({ param: { id } })),
    onSettled: refresh,
  });
}

/** Links a project to its GitHub repo, or clears it with null. `repo` is already trimmed and lowercase. */
export function useSetProjectRepo() {
  const refresh = useRefreshTokens();
  return useMutation({
    mutationFn: async ({ slug, repo }: { slug: string; repo: string | null }): Promise<SettingsProject> =>
      readJson(await api.api.projects[":project"].repo.$put({ param: { project: slug }, json: { repo } })),
    onSettled: refresh,
  });
}
