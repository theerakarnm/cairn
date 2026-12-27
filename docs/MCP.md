# MCP server

Bots write the board only through one remote MCP server on the Worker.
There is no REST write API.
The owner's browser session never authorizes it.
The one other write path is GitHub's signed webhook, which moves lanes and tasks from pushes and pull requests (see [ARCHITECTURE.md](ARCHITECTURE.md#github-webhook)).

## Endpoint
- `POST /api/mcp`, JSON over HTTP, stateless: every request stands alone.
- Send `Authorization: Bearer <writer token>`.
- GET and DELETE answer 405. There are no subscription streams.
- A request with an `Origin` header that differs from the Worker's own origin is refused with 403.
- A missing, wrong, malformed or revoked token answers 401. Revocation is checked on every request.
- Refusals at the endpoint (403, 401, 429) carry an English `error.message`. The status and `error.code` are the same as for the browser's endpoints, whose messages are Thai.
- The body may be at most 128 KiB, counted on the bytes actually read. A JSON-RPC batch is refused.

## Rate limits
Both use the `RATE_LIMIT_API` binding (120 requests per minute per key).
- `mcp-ip:<CF-Connecting-IP>` runs before any database lookup.
- `writer:<token id>` runs after the token is accepted.

## Tools per role
A role that may not call a tool does not see it. For that role the tool is unknown.

| Tool | front_desk | ba | coordinator | engineer |
| --- | --- | --- | --- | --- |
| `create_project(name, slug, repo?)` | yes | | | |
| `create_backlog_item(project_id, title, chat_url)` | yes | | | |
| `write_spec(backlog_item_id, spec)` | yes | yes | | |
| `create_lane(backlog_item_id, name, slug, repo, branch?)` | | | yes | |
| `claim_lane(lane_id, model, effort)` | | | | yes |
| `checkpoint(lane_id, commit_sha, notes, dirty_files, unpushed_commits, end_run?)` | | | | yes |
| `pause_for_limit(lane_id, commit_sha, notes, dirty_files, unpushed_commits, resume_after?)` | | | | yes |
| `close_lane(lane_id, outcome, pr_url?, dirty_files, unpushed_commits)` | | | yes | yes |
| `worktree_deleted(lane_id)` | | | | yes |
| `create_task(lane_id, title, chat_url, description?)` | | | yes | |
| `update_task(task_id, title?, description?)` | | | yes | |
| `open_pr(task_id, pr_url)` | | | yes | |
| `finish_task(task_id)`, `cancel_task(task_id)` | | | yes | |
| `set_checklist(task_id, items)` | | | yes | |
| `tick_item(task_id, item_id)` | | | | yes |
| `raise_flag(target, reason, chat_url)` | yes | yes | yes | |
| `clear_flag(target)` | yes | | | |
| `list_projects`, `get_project(project_id)`, `get_backlog_item(backlog_item_id)` | yes | yes | yes | yes |
| `list_lanes(project_id, limit?)`, `get_lane(lane_id)`, `get_task(task_id)` | yes | yes | yes | yes |

- `target` is `{ "kind": "backlog_item" | "task", "id": "..." }`.
- A coordinator or engineer works only in the projects bound to its token. An id from another project answers `not_found`, the same as an id that does not exist.
- `create_project` takes an optional `repo`, the project's GitHub repo as `owner/name`. It is stored in lowercase and is unique: a repo another project has is a `conflict` with message `repo_taken`. A taken slug is still `A project with this slug already exists`.
  Project views (`list_projects`, `get_project`) include `repo`, null when the project has none.
- `write_spec` sets the text and moves the item from `queue` to `spec`.
- `open_pr` moves a task from `in_progress` to `pr_open`. Repeating it with the same URL changes nothing. A new URL replaces the URL.
- `finish_task` and `cancel_task` work from `in_progress` or `pr_open`. Repeating the same ending changes nothing. Switching between done and cancelled is a `conflict`.
- `raise_flag` answers `raised` or `already_raised`. An existing flag and its reason are never overwritten.
- Only `raised` sends the owner a web push. The tool answers without waiting for it, and a failed push never changes the answer.
- Finishing or cancelling a task does not clear its flag.
- `update_task` changes the title, the description or both, on a task of any status. At least one of them is required.
  It answers `updated`, or `unchanged` when nothing differs.
  A blank or null `description` clears it.
- Every task change writes one event: `created` (`create_task`), `pr_opened` and `pr_updated` (`open_pr`), `finished`, `cancelled`, `updated` (`update_task`), `checklist_set` (`set_checklist`) and `checklist_ticked` (`tick_item`).
  A call that changes nothing, a conflict and a `not_found` write no event.
  The GitHub webhook writes the same kinds with `actor_role` `github`, see [ARCHITECTURE.md](ARCHITECTURE.md#github-webhook). A `pr_opened` event it writes on a reopen has the note `reopened`.
  The note of an `updated` event names the changed fields, such as `title,description`, never their text.
  The note of a `checklist_set` event gives the item count, such as `3 items`, and the note of a `checklist_ticked` event the item's place counting from 1, such as `item 2`. Neither holds item text.
- `get_project` lists backlog items without spec text, lanes, and the tasks that are open or flagged. `get_backlog_item` includes the spec text.

### Lane and task reads
Every role may read, inside the projects its token may see.
A lane or task of another project answers `not_found`, exactly as an id that does not exist.

- `list_lanes` answers `{ lanes, truncated }`: the project's lanes, newest first, with the same fields as the lanes of `get_project`.
  `limit` defaults to 50 and may be 1 to 200. `truncated` is true when the project has more lanes than were listed.
- `get_lane` answers `{ lane, tasks }`: the lane and all its tasks, finished and cancelled ones included, oldest first.
- `get_task` answers the task with the same fields as the tasks of `get_project`, its flag included, plus `description`, `events` and `checklist`.
  `events` is a list of `{ kind, at, actor_role, note }`, oldest first. A task made before events existed has none for its earlier changes.
  `checklist` is a list of `{ id, position, text, done_at, done_by_role }` in position order, starting at 0. A task with no checklist has an empty list.
  The tasks of `get_project` and `get_lane` have no `description`, no `events` and no `checklist`.

### Checklists
The coordinator owns the items of a task's checklist. The engineer only ticks them, and a tick is never undone.

- `set_checklist` replaces the whole checklist with `items`, in order: 0 to 30 texts, each trimmed and 1 to 200 characters.
  It works on a task of any status.
  It answers `set`, or `unchanged` when the texts are the same, in the same order, as now. `unchanged` writes no event.
- A ticked item must stay, with exactly the same text. It keeps its id, its tick and who ticked it, and moves to its place in the new list.
  When the same text appears more than once, ticked items take the equal texts from the first one on.
- Every unticked item is replaced by a new item with a new id, even when its text did not change.
  An engineer holding an old unticked `item_id` gets `not_found` and reads `get_task` again.
- An empty `items` removes every unticked item.
- `conflict` with message `ticked_item_missing`: a ticked item has no equal text in `items`. Nothing is written.
  Fixing a typo in a ticked item is this conflict too, by design: a tick is for the text that was ticked.
- `conflict` with message `checklist_changed`: the checklist was replaced or ticked between the read and the write. Nothing is written. Read it and send it again.
- `tick_item` ticks one item, only while the caller holds the run lock of the task's lane (`claim_lane`, same token name, lease not expired). The task's status does not matter.
  It answers `ticked`, or `already_ticked` for an item that is ticked already; that keeps the first tick's time and writes no event.
- `conflict` with message `not_claimed`: the task is visible but the caller does not hold its lane's lock, or the lease has run out.
- `not_found` with message `checklist item not found`: the task or the item does not exist, the item belongs to another task, or the task is outside the token's projects.

### Lane run tools
The lane stores the worktree facts. Cairn never reads git or the disk: the engineer reports them.

- `create_lane` takes `slug` and `repo` as required, each one path segment matching `^[a-z0-9]+(-[a-z0-9]+)*$` and at most 64 characters.
- `branch` defaults to `slug`, is at most 128 characters, and is refused when it contains `..`, a space, or a leading or trailing slash.
- `worktree_path` is not an argument. The server writes `~/wt/<repo>/<slug>`.
- `claim_lane` takes the one machine-wide lock for 30 minutes, sets the lane `running`, stores `model` and `effort`, and counts the attempt.
  It also opens a run row with the model and the attempt, and ends any run still open, of any lane, as superseded. A refused claim writes no run row.
  `checkpoint` with `end_run`, `pause_for_limit` and `close_lane` end the lane's open run row.
  It returns `worktree_path`, `branch`, `notes`, `last_wip_sha`, `previous_state`, and `worktree_expected`.
  `worktree_expected` is true only when a checkpoint was saved before, so the engineer reuses that folder.
- `checkpoint` saves `commit_sha` (7 to 64 hex characters), `notes`, `dirty_files`, and `unpushed_commits`, and renews the lease.
  `end_run` true releases the lock and sets the lane `idle`.
- `pause_for_limit` saves the same checkpoint and sets the lane `paused_usage_limit`.
  It releases the lock this lane holds.
  `resume_after` is an ISO 8601 time. When it is present it also becomes the global block, and every claim is refused until then.
  When it is omitted only this lane is paused and no block is set.
  A time that is not in the future is `invalid_input` and changes nothing.
  A second pause can extend the block but never shorten it.
- `close_lane` takes `outcome` (`merged` or `dropped`), stores the counts and an optional `pr_url`, and releases the lock.
  Repeating the same outcome answers `unchanged`.
  Closing the other way after a close is `lane_closed`.
- `worktree_deleted` is refused until the lane is `merged` or `dropped` and the last reported `dirty_files` and `unpushed_commits` are both zero.
  A missing count is not a zero count.
- `notes` is at most 4000 characters and must not contain customer text or secrets. The server does not check the content.
- `model` is at most 64 characters and `effort` is at most 32.
- The lock is machine-wide: only one lane can run at a time.
  The usage block is account-wide: while it is in force every lane, including the paused one, is refused.
- `get_project` returns the lane fields, including `worktree_path` and the nulls on a lane created before this change.
- The GitHub webhook moves a lane with the same project, branch and repo (the folder name, or `owner/name`) instead of making a second one, so create the lane with the branch you will push.
  When GitHub merges or closes the PR it closes the lane and frees its lock. A later `close_lane` with the same outcome answers `unchanged` and does not store its counts, so send the last `checkpoint` before the merge.
  A lane GitHub made has `owner/name` as its repo and no `worktree_path`.
- Put a line `Cairn-Item: <backlog_item_id>` in the PR body or a commit message to file a lane GitHub makes under that item.

### Refusals
Refusals are tool errors with a stable code and, for a conflict, the facts the bot needs.

- `not_found` when the lane does not exist or is outside the token's projects.
- `conflict` with message `slug_taken` and `lane_id` of the lane that already owns the slug.
- `conflict` with message `runner_busy` and `lane_id`, `worktree_path`, and `holder` of the lane that holds the lock.
- `conflict` with message `paused_usage_limit` and `resume_after`, an ISO 8601 time.
- `conflict` with message `lane_unidentified`: the lane has no slug or repo, so there is no path to resume.
- `conflict` with message `lane_closed`: the lane is already `merged` or `dropped`.
- `conflict` with message `lane_not_closed` and `state`: a worktree deletion on a lane that is not closed.
- `conflict` with message `unpushed_or_dirty`: a deletion whose last counts are missing or above zero.
- `invalid_input` when `resume_after` is not in the future.
- `internal_error` for an unexpected failure.

### Limits
- Names 100, titles 200, flag reasons 500, task descriptions 10000, specs 20000 characters.
- Chat links are https URLs (with no user name or password) or `openmausbot://thread/<thread uuid>?bot=<bot uuid>`, and PR links are https URLs (with no user name or password).
  Both are at most 2048 characters.
- Slugs match `^[a-z0-9]+(-[a-z0-9]+)*$` and are at most 64 characters.
- Unknown arguments are refused.

## Token setup
The owner issues, binds and revokes tokens in Settings.
The Settings page is at `/settings`; its API is `/api/settings/tokens`, for the owner's session only.
A writer token or any other session gets 401 there.

- `GET /api/settings/tokens` lists active tokens newest first and revoked tokens last revoked first, each with its projects. It also returns `projects`, every project on the board, for the picker. A front desk or BA token shows `"all"`. No token or hash is ever sent.
- `POST /api/settings/tokens` with `{ name, role, projectIds }` issues a token and answers 201 with the plain token once, sent with `Cache-Control: no-store`. Only its SHA-256 hash is stored.
- `PUT /api/settings/tokens/:id/projects` with `{ projectIds }` replaces all the projects of an active coordinator or engineer token at once.
- `POST /api/settings/tokens/:id/revoke` revokes the token. Its project bindings are kept.
- An unknown or revoked token id answers 404 `NOT_FOUND`, a second revoke 409 `CONFLICT`, and an active name that is taken 409 `CONFLICT`.
- Projects on a front desk or BA token, an unknown project id, or a bad name or role answer 400 `VALIDATION_ERROR` and change nothing.
- A coordinator or engineer issued with no projects works, and the answer carries `warning: "unbound"`: the token sees no project until it is bound.

The CLI `scripts/writer-token.ts` is the fallback and follows the same rules (the name pattern is shared in `src/shared/writer-roles.ts`).
It names projects by slug instead of id, and `bind` adds projects instead of replacing them.
It runs `wrangler d1 execute cairn` against the local database by default.
**`--remote` writes to the production database. Only the owner runs it, and only when the owner means to.**

```
bun run writer-token -- issue <name> <front_desk|ba|coordinator|engineer> [project-slug ...] [--local|--remote]
bun run writer-token -- bind <name> <project-slug> [project-slug ...] [--local|--remote]
bun run writer-token -- revoke <name> [--local|--remote]
```

- `--local` is the default. `--local` with `--remote`, any other option, or an extra argument is refused before any database call.
- A token is `cairn_` plus 32 random bytes in base64url. It is printed once, after it is stored, and is not written to any file. Only its SHA-256 hash is stored.
- A name uses letters, digits, `_`, `.` and `-`, up to 64 characters. There can be only one active token per name.
- Project slugs can only be given to a coordinator or engineer. An unknown slug fails and nothing is changed.
- `issue` for a coordinator or engineer with no project slugs works, but prints a warning on stderr: the token can do nothing until you run `bind`.

Order of setup:

1. Issue the front desk token.
2. The front desk creates the projects over MCP.
3. Issue each coordinator or engineer token with its projects, or issue it first and bind it later.
4. Day one: the front desk creates backlog items for the open work first, because coordinators cannot create them.

## Revoking
Revoking in Settings (`POST /api/settings/tokens/:id/revoke`) or with `bun run writer-token -- revoke <name>` stops the token on its next request.
Issue a new token under the same name afterwards if the bot needs one.
