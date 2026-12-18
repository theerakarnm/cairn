/** A made-up webhook secret, the same in every test run. Never a real one. */
export const mockWebhookSecret = "dummy_test_webhook_secret";

/** Signs `body` the way GitHub does for X-Hub-Signature-256, with real Web Crypto. */
export async function signGithubBody(body: string, secret = mockWebhookSecret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return `sha256=${[...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

type RepoFields = { fullName?: string };

function repository({ fullName = "Example-Owner/Example-Repo" }: RepoFields = {}) {
  const [, name = fullName] = fullName.split("/");
  return { full_name: fullName, name, html_url: `https://github.com/${fullName}`, private: false };
}

type PushFields = RepoFields & { ref?: string; after?: string; deleted?: boolean; messages?: string[] };

/** A push payload with only the fields GitHub always sends that Cairn reads, plus a few it ignores. */
export function pushPayload({ ref = "refs/heads/lane/example-api", after = "a".repeat(40), deleted = false, messages = ["Add a thing"], ...repo }: PushFields = {}) {
  const commits = messages.map((message, index) => ({ id: `${index}`.padStart(40, "c"), message, distinct: true }));
  return {
    ref,
    before: "0".repeat(40),
    after,
    created: false,
    deleted,
    forced: false,
    repository: repository(repo),
    pusher: { name: "example-bot" },
    commits,
    head_commit: commits.at(-1) ?? null,
  };
}

type PullRequestFields = RepoFields & {
  action?: string;
  number?: number;
  branch?: string;
  sha?: string;
  title?: string;
  body?: string | null;
  merged?: boolean;
  headRepo?: string | null;
  previousTitle?: string;
};

/** A pull_request payload; `headRepo` is the fork's full name, or null when the fork was deleted. */
export function pullRequestPayload({
  action = "opened",
  number = 7,
  branch = "lane/example-api",
  sha = "b".repeat(40),
  title = "Add the example API",
  body = null,
  merged = false,
  previousTitle,
  ...fields
}: PullRequestFields = {}) {
  const repo = repository(fields);
  const headRepo = fields.headRepo === undefined ? repo.full_name : fields.headRepo;
  return {
    action,
    number,
    ...(previousTitle === undefined ? {} : { changes: { title: { from: previousTitle } } }),
    pull_request: {
      number,
      html_url: `${repo.html_url}/pull/${number}`,
      title,
      body,
      state: action === "closed" ? "closed" : "open",
      merged,
      head: { ref: branch, sha, repo: headRepo === null ? null : { full_name: headRepo } },
      base: { ref: "feature/example", sha: "d".repeat(40), repo: { full_name: repo.full_name } },
    },
    repository: repo,
  };
}
