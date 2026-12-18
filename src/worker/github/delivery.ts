import { z } from "zod";
import { isHttpsLink } from "../../shared/links";

export const PULL_REQUEST_ACTIONS = ["opened", "reopened", "synchronize", "edited", "closed"] as const;

export type PullRequestAction = (typeof PULL_REQUEST_ACTIONS)[number];

/** The repo a delivery came from. `fullName` and `name` are lowercase, the way projects.repo stores them. */
export type GithubRepo = { fullName: string; name: string; url: string };

type BranchFacts = {
  repo: GithubRepo;
  branch: string;
  /** The backlog item title part for a branch with no lane yet: see featureOf. */
  feature: string;
  sha: string;
  branchUrl: string;
  /** `Cairn-Item:` ids found in the PR body or the pushed commit messages, in order. Not yet checked against any project. */
  itemIds: readonly string[];
};

export type PushEvent = BranchFacts & { kind: "push" };

export type PullRequestEvent = BranchFacts & {
  kind: "pull_request";
  action: PullRequestAction;
  prUrl: string;
  title: string;
  /** The title before an `edited` delivery changed it; null when the title did not change. */
  previousTitle: string | null;
  merged: boolean;
};

export type BranchEvent = PushEvent | PullRequestEvent;

/** Why a delivery that is well formed changes nothing. None of these is an error. */
export type IgnoreReason =
  | "event_not_handled"
  | "action_not_handled"
  | "not_a_branch"
  | "branch_deleted"
  | "from_fork"
  | "protected_branch"
  | "branch_not_tracked";

export type GithubDelivery = { kind: "ping" } | { kind: "ignored"; reason: IgnoreReason } | { kind: "invalid" } | BranchEvent;

const PROTECTED_BRANCHES: ReadonlySet<string> = new Set(["develop", "dev", "main", "master", "staging"]);
const TRACKED_PREFIXES = ["lane/", "feature/", "feat/", "fix/", "chore/"] as const;
const BRANCH_REF = "refs/heads/";
const ZERO_SHA = /^0+$/;
const CAIRN_ITEM = /^Cairn-Item: ([0-9a-f-]{36})\s*$/gm;

const httpsUrl = z.string().refine(isHttpsLink);
const repository = z.object({ full_name: z.string().min(1), name: z.string().min(1), html_url: httpsUrl });

const pushPayload = z.object({
  ref: z.string(),
  after: z.string(),
  deleted: z.boolean(),
  repository,
  commits: z.array(z.object({ message: z.string() })),
});

const pullRequestPayload = z.object({
  action: z.string(),
  repository,
  changes: z.object({ title: z.object({ from: z.string() }).optional() }).optional(),
  pull_request: z.object({
    html_url: httpsUrl,
    title: z.string().trim().min(1),
    body: z.string().nullable(),
    merged: z.boolean().nullable().optional(),
    head: z.object({ ref: z.string(), sha: z.string(), repo: z.object({ full_name: z.string() }).nullable() }),
    base: z.object({ repo: z.object({ full_name: z.string() }) }),
  }),
});

type RepositoryPayload = z.output<typeof repository>;

function repoOf(payload: RepositoryPayload): GithubRepo {
  return { fullName: payload.full_name.toLowerCase(), name: payload.name.toLowerCase(), url: payload.html_url };
}

function trackedPrefix(branch: string) {
  return TRACKED_PREFIXES.find((prefix) => branch.startsWith(prefix) && branch.length > prefix.length) ?? null;
}

function branchIgnoreReason(branch: string): IgnoreReason | null {
  if (PROTECTED_BRANCHES.has(branch)) return "protected_branch";
  return trackedPrefix(branch) === null ? "branch_not_tracked" : null;
}

/**
 * The feature a tracked branch belongs to: the branch without its prefix, and for `lane/*` also without its
 * last `-<lane>` part, so `lane/token-settings-api` and `feature/token-settings` share "token-settings".
 */
export function featureOf(branch: string) {
  const prefix = trackedPrefix(branch) ?? "";
  const rest = branch.slice(prefix.length);
  if (prefix !== "lane/") return rest;
  const lastDash = rest.lastIndexOf("-");
  return lastDash > 0 ? rest.slice(0, lastDash) : rest;
}

function cairnItemIds(texts: readonly string[]) {
  const ids = texts.flatMap((text) => [...text.matchAll(CAIRN_ITEM)].map((match) => match[1] ?? ""));
  return [...new Set(ids.filter((id) => id !== ""))];
}

function branchUrl(repo: GithubRepo, branch: string) {
  return `${repo.url}/tree/${branch.split("/").map(encodeURIComponent).join("/")}`;
}

function branchFacts(repo: GithubRepo, branch: string, sha: string, texts: readonly string[]): BranchFacts {
  return { repo, branch, feature: featureOf(branch), sha, branchUrl: branchUrl(repo, branch), itemIds: cairnItemIds(texts) };
}

function parsePush(payload: unknown): GithubDelivery {
  const parsed = pushPayload.safeParse(payload);
  if (!parsed.success) return { kind: "invalid" };
  const push = parsed.data;
  if (!push.ref.startsWith(BRANCH_REF)) return { kind: "ignored", reason: "not_a_branch" };
  if (push.deleted || ZERO_SHA.test(push.after)) return { kind: "ignored", reason: "branch_deleted" };
  const branch = push.ref.slice(BRANCH_REF.length);
  const reason = branchIgnoreReason(branch);
  if (reason) return { kind: "ignored", reason };
  const messages = push.commits.map((commit) => commit.message);
  return { kind: "push", ...branchFacts(repoOf(push.repository), branch, push.after, messages) };
}

function handledAction(action: string): PullRequestAction | null {
  return PULL_REQUEST_ACTIONS.find((handled) => handled === action) ?? null;
}

function parsePullRequest(payload: unknown): GithubDelivery {
  const parsed = pullRequestPayload.safeParse(payload);
  if (!parsed.success) return { kind: "invalid" };
  const { action: rawAction, repository: repoPayload, changes, pull_request: pr } = parsed.data;
  const action = handledAction(rawAction);
  if (action === null) return { kind: "ignored", reason: "action_not_handled" };
  // A fork's branch is not one of ours, even when its name looks like a lane.
  if (pr.head.repo?.full_name.toLowerCase() !== pr.base.repo.full_name.toLowerCase()) return { kind: "ignored", reason: "from_fork" };
  const reason = branchIgnoreReason(pr.head.ref);
  if (reason) return { kind: "ignored", reason };
  return {
    kind: "pull_request",
    ...branchFacts(repoOf(repoPayload), pr.head.ref, pr.head.sha, [pr.body ?? ""]),
    action,
    prUrl: pr.html_url,
    title: pr.title.trim(),
    previousTitle: changes?.title?.from ?? null,
    merged: pr.merged === true,
  };
}

/** Turns a verified delivery into what Cairn acts on. `eventName` is the X-GitHub-Event header. */
export function parseGithubDelivery(eventName: string | undefined, payload: unknown): GithubDelivery {
  switch (eventName) {
    case "ping":
      return { kind: "ping" };
    case "push":
      return parsePush(payload);
    case "pull_request":
      return parsePullRequest(payload);
    default:
      return { kind: "ignored", reason: "event_not_handled" };
  }
}
