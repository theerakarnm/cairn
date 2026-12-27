# Architecture

Cairn is one Cloudflare Worker.
Hono serves the API under `/api/*`.
The React and Vite client is served as static assets by the same Worker.

The shell, the MCP write path, the GitHub webhook, the board read API, the overview UI and flag push exist today.

## Stack
- Worker and Hono (`src/worker`)
- D1 with Drizzle (`src/worker/db`, migrations in `drizzle/`)
- Better Auth, email and password (`src/worker/auth`)
- Resend for auth emails only (`src/worker/email`)
- React, Vite, Tailwind, TanStack Query, React Router (`src/client`)
- i18next with Thai only (`src/client/i18n/th.json`)
- Web Push with VAPID (`src/worker/push`, `src/client/push`, `src/client/sw.ts`)
- Cloudflare Turnstile and Workers Rate Limiting

## Request flow
`wrangler.jsonc` sets `run_worker_first` to `/api/*`.
Every other path is a static asset, and unknown paths fall back to the client app (single-page app).

An `/api/*` request goes through `src/worker/app.ts`:

1. `requestId` gives it an id for logs.
2. `securityHeaders` adds the headers from `src/shared/security-headers.ts`.
   `public/_headers` sends the same headers for static assets, and a test keeps both in sync.
3. The route runs.
4. `errors.ts` turns any thrown error into the app's error shape with a code from `src/shared/error-codes.ts`.

| Route | Access |
| --- | --- |
| `/api/health` | public |
| `/api/config` | public, returns the Turnstile site key |
| `/api/auth/*` | Better Auth, rate limited by IP |
| `/api/me` | signed-in owner |
| `/api/board` | signed-in owner, `GET` only |
| `/api/lanes` | signed-in owner, `GET` only |
| `/api/overview` | signed-in owner, `GET` only |
| `/api/projects/:project`, `/api/projects/:project/lanes/:lane`, `/api/projects/:project/lanes/:lane/tasks/:task` | signed-in owner, `GET` only |
| `PUT /api/projects/:project/repo` | signed-in owner, links a project to its GitHub repo or clears it |
| `/api/push/*` | signed-in owner |
| `GET /api/settings/tokens` | signed-in owner, lists writer tokens without their hashes, and every project with its repo |
| `POST /api/settings/tokens` | signed-in owner, issues a writer token and shows it once |
| `PUT /api/settings/tokens/:id/projects` | signed-in owner, replaces a coordinator or engineer token's projects |
| `POST /api/settings/tokens/:id/revoke` | signed-in owner, revokes a writer token |
| `/api/mcp` | bot with a writer token, see [MCP.md](MCP.md) |
| `POST /api/github/webhook` | GitHub, signed with `GITHUB_WEBHOOK_SECRET`, see [GitHub webhook](#github-webhook) |

## Auth rules
- One owner. The only email that can sign in is the `OWNER_EMAIL` secret. If it is missing or malformed, auth requests fail with 500.
- Sign-up is disabled. A database hook refuses to create any user other than the owner.
- The owner account is created by the first password reset request for `OWNER_EMAIL`. A reset request for any other email does nothing.
- Sign-in for any other email gets the same answer as a wrong password, and takes about the same time.
- `/api/auth/request-password-reset` needs a valid Turnstile token in the `x-turnstile-token` header.
- `requireSession` guards the routes under `/api` except auth, health, config, `/api/mcp` and `/api/github/webhook`. It accepts only a session of the current owner email, then applies the per-user API rate limit.
- Cookies are `httpOnly`, `secure`, `sameSite=lax`.
- Rate limits are Workers Rate Limiting bindings: `RATE_LIMIT_AUTH` is 20 requests per minute per IP, `RATE_LIMIT_API` is 120 per minute per key: the signed-in user, or for `/api/mcp` the IP and the writer.
- The client guards routes with `SignedInOnly` and `SignedOutOnly` (`src/client/auth/guards.tsx`).

## Tables
Timestamps are UTC epoch milliseconds set by the server.

- Better Auth tables: `user`, `session`, `account`, `verification` (`src/worker/db/auth-schema.ts`).
- `push_subscriptions`: `id`, `user_id` (cascade delete), `endpoint` (unique), `p256dh`, `auth`, `created_at`.

Board tables (`src/worker/db/schema.ts`):

- `projects`: `id`, `name`, `slug` (unique), `created_at`, `repo` (the GitHub repo as lowercase `owner/name`, unique, nullable).
- `backlog_items`: `project_id`, `title`, `spec`, `column` (`queue` or `spec`), `chat_url`, the flag fields, `moved_at`, `created_at`.
- `lanes`: `backlog_item_id`, `project_id` (copied from the backlog item), `name`, `created_at`, and the nullable worktree fields `slug` (unique per project when set), `repo`, `branch`, `worktree_path`, `state` (`new`, `running`, `paused_usage_limit`, `idle`, `merged`, `dropped`, or null on an old row), `state_at`, `last_wip_sha`, `last_wip_at`, `dirty_files`, `unpushed_commits`, `notes`, `model`, `effort`, `attempts`, `pr_url`, `worktree_deleted_at`.
  Indexed on `(repo, branch)` for the GitHub webhook.
- `runner`: one row with `id = 1`, holding the machine-wide run lock: `lane_id`, `holder`, `lease_expires_at`, `blocked_until`, `blocked_reason`.
- `lane_run_log`: one row per lane run: `lane_id`, `started_at`, `ended_at` and `end_reason` (both null while the run is open; the reason is `ended`, `paused_usage_limit`, `merged`, `dropped` or `superseded`), `model`, `attempt`.
  Indexed on `(lane_id, ended_at)` and on `started_at`.
- `tasks`: `lane_id`, `project_id` (copied from the lane), `title`, `description` (nullable), `status` (`in_progress`, `pr_open`, `done`, `cancelled`), `pr_url`, `finished_at`, `chat_url`, the flag fields, `moved_at`, `created_at`, `checklist_rev` (0 on a new or old task).
- `task_checklist_items`: `task_id`, `position` (from 0, in list order), `text`, `done_at` and `done_by_role` (both null until the item is ticked, then both set; a `CHECK` keeps them together).
  Old tasks have no items.
- `task_events`: `task_id`, `kind` (`created`, `pr_opened`, `pr_updated`, `finished`, `cancelled`, `updated`, `checklist_set`, `checklist_ticked`), `at`, `actor_role` (the writer's role, or `github` for a move the GitHub webhook made; `github` is never a token role), `note` (the changed field names of an `updated` event, the item count of a `checklist_set` event, the item's place of a `checklist_ticked` event; never any text).
  Each event is written in the same `db.batch` as its change, under the same `WHERE`, so it exists exactly when the change happened.
  `kind` and `actor_role` have no `CHECK`, so a new kind needs no table rebuild; the writers only use the listed values.
  Tasks made before this table existed have no events.
- `writer_tokens`: `name`, `role` (`front_desk`, `ba`, `coordinator`, `engineer`), `token_hash` (unique), `created_at`, `revoked_at`. One active token per name.
- `writer_token_projects`: the projects a coordinator or engineer token is bound to.
- `github_deliveries`: `id` (the `X-GitHub-Delivery` id), `received_at`, `outcome` (`applied` or `ignored`), `reason` (why an ignored delivery wrote nothing: `task_done`, `task_cancelled` or `slug_conflict`; null when applied). One row per delivery the webhook took in for a project; rows older than 30 days are deleted by later deliveries.

Writer tokens are issued, bound and revoked through `/api/settings/tokens` (`src/worker/routes/settings-tokens.ts`, `src/worker/db/writer-token-admin.ts`), or with the CLI as a fallback, see [MCP.md](MCP.md).
Issuing is one `db.batch`: the token insert lets the active-name unique index decide a clash, and the bindings are inserted by the new token's id, so a clashing name binds nothing.

Migration `0003_serious_mach_iv.sql` rebuilds `writer_tokens` to widen the role check to include `engineer`.
D1 ignores `PRAGMA foreign_keys=OFF`, so the migration also rebuilds `writer_token_projects`: it copies the bindings aside, drops both tables, recreates them and restores the rows.
It was hand-edited after generation for that reason, and its local apply was checked with a binding row present.

The flag fields are `flag_reason`, `flag_chat_url` and `flag_raised_at`.
They are all null or all set.
`CHECK` constraints keep column, status and role values valid, and keep `finished_at` set exactly when a task is done or cancelled.
Ids are uuidv7.

## MCP write path
`src/worker/routes/mcp.ts` serves the MCP server (official SDK, `createMcpHandler`, stateless, one server per request).
`requireWriter` runs first: origin check, per-IP rate limit, bearer token lookup by SHA-256 hash, per-writer rate limit.
`src/worker/mcp/permissions.ts` is the one table of which role may call which tool; a server only registers the tools its role may call.
Every board query takes a `Scope`.
A coordinator's or engineer's project allow-list is part of each SQL statement, so a check and its write are atomic.
Task moves are a table in `src/worker/db/task-moves.ts`.
`src/worker/db/lane-runs.ts` holds the machine-wide run lock.
A claim writes the runner row and the lane state in one `db.batch`, so both move or neither does.
The lease is 30 minutes.
`checkpoint` renews it, and a checkpoint with `end_run`, a pause, or a close releases it.
A usage block on the runner row refuses every claim until its time.
Every run is a row in `lane_run_log`, written in the same `db.batch` as the change it records:

- A claim first ends every open row, of any lane, as `superseded`, then opens a new row with the claim's `model` and `attempt` (the lane's attempts before the claim, plus one), then takes the lock and updates the lane.
  The two log statements run before the runner upsert, so they carry the upsert's own condition on the runner as it was before the claim (no row, or a lock that is free, expired or this lane's, and no usage block in force), plus the lane not being closed.
  A refused claim writes no log row and ends none.
- `checkpoint` with `end_run` ends the lane's own open row as `ended`; a checkpoint without it changes no row.
- `pause_for_limit` ends the lane's own open row as `paused_usage_limit`.
- `close_lane` ends the lane's own open row as `merged` or `dropped`. Closing again the same way writes nothing.
- An open row whose lease ran out stays open until the next claim supersedes it. Pages show it as stale and never give it a duration.

So at most one row is open at a time.
`src/worker/db/checklists.ts` writes checklists.
`set_checklist` reads the items and `checklist_rev`, plans the change with the pure `planChecklist`, then writes it in one `db.batch`: the event first, then the moves, the delete of every unticked item and the inserts, and last a bump of `checklist_rev`.
Every statement requires the rev it read, so a replace or a tick in between makes the whole batch write nothing and the tool answers `conflict`.
`tick_item` ticks in one `db.batch` (event, rev bump, tick), each statement requiring the item to be unticked and the runner row to hold the task's lane for this token name with an unexpired lease.
Details and operator steps: [MCP.md](MCP.md).

## GitHub webhook
`POST /api/github/webhook` (`src/worker/routes/github.ts`) moves lanes and tasks when a branch is pushed or its pull request changes, so the board follows GitHub even when no bot calls MCP.
It is not a bot write path: it takes no writer token, only a signed delivery.
Cairn stores no GitHub token and never calls GitHub.
It has no rate limit: GitHub sends every repo's deliveries from a few shared addresses, and an unsigned request stops at the signature check.

1. A delivery whose `Content-Length` is over 25 MB, GitHub's own limit, is 413 `PAYLOAD_TOO_LARGE` before its body is read.
   Otherwise the raw body is read once. `X-Hub-Signature-256` must be the HMAC SHA-256 of it under `GITHUB_WEBHOOK_SECRET`, checked with Web Crypto `verify` (`src/worker/github/signature.ts`). A missing or wrong signature is 401 and writes nothing. With no secret set, every delivery is 500.
2. Only then is the body parsed (`src/worker/github/delivery.ts`) into a ping, a branch event, or a typed reason to ignore it.
   `ping` answers 200. Any event but `push` and `pull_request` (`opened`, `reopened`, `synchronize`, `edited`, `closed`) answers 204, and so do tags, deleted branches, pull requests from a fork, the branches `develop`, `dev`, `main`, `master`, `staging`, and any branch not under `lane/`, `feature/`, `feat/`, `fix/` or `chore/`.
3. The project is the one whose `repo` is the delivery's repo in lowercase. With none, the answer is 202 and one log line names the repo; nothing is written.
4. The lane is the project's oldest lane with that branch whose `repo` is `owner/name` or only `name` (a lane made through MCP stores the repo folder name). For a pull request the branch is its head branch.
5. With no lane yet, the lane goes under the backlog item named by a line `Cairn-Item: <id>` in the PR body or a pushed commit message, when that item is in this project; else under the item `GitHub: <feature>`, made in the queue when missing. `<feature>` is the branch without its prefix, and for `lane/*` also without its last `-<part>`, so `lane/token-settings-api` and `feature/token-settings` share an item.
   A new lane has the branch as its name, the branch with `/` turned into `-` as its slug, `owner/name` as its repo, and no worktree path.
   When another lane of the project already holds that slug, the slug ends with `-` and the first 6 hex characters of the branch's SHA-256, so `feature/a/b` and `feature/a-b` each get a lane.
   The lane is inserted only while no lane is found for the branch, so every later statement of the batch finds it by branch.
   If there is still no lane for the branch after the batch (both slugs held), the delivery is stored as `ignored` with reason `slug_conflict`. The `GitHub: <feature>` item it made, if any, stays.
6. The pure `decideGithubWrites` (`src/worker/github/github-moves.ts`) turns the event and the lane's latest task into writes, and `applyGithubDelivery` (`src/worker/db/github-deliveries.ts`) runs them in one `db.batch`.
   Each write carries the state it moves from in its `WHERE`, so a racing delivery changes nothing instead of moving a task the wrong way.

The moves, one task per lane (the lane's latest):

- A push: the lane gets a task if it has none (titled with the branch, `chat_url` the branch page, in progress), a `new` lane or one closed while its task was open goes `running`, and the head is stored in `last_wip_sha` and `last_wip_at`. An idle or paused lane keeps its state: its bot owns it.
- A new head on a task with its PR open also writes `pr_updated`, once per head, whether the push or the `synchronize` arrives first.
- `opened`, `synchronize`, `edited`: an in-progress task moves to `pr_open` with the PR link, and the lane stores the PR link. A task GitHub named takes the PR title and link; a task a bot named keeps its title and chat link.
- `closed` and merged: the task is `done` and the lane `merged`, whatever branch the PR went into. Closed without a merge: `cancelled` and `dropped`. Either one frees the run lock if the lane holds it and ends its open run, as `close_lane` does.
- `reopened` is the only move back: a done or cancelled task returns to `pr_open` with `finished_at` cleared in the same update, and a closed lane goes `running`.
- Anything else on a done or cancelled task (a push, or a PR opened, synchronized or edited) changes nothing, so a late or repeated delivery never takes a task back. No timestamps are compared. The delivery is stored as `ignored` with reason `task_done` or `task_cancelled`.

Every move writes its task event with role `github`. GitHub raises no flags.
The batch starts with an insert of the delivery id, its outcome and reason into `github_deliveries`, for an ignored delivery too. D1 runs a batch as one transaction, so a redelivery, even a concurrent one, fails on the primary key and rolls back: the answer is 200 `duplicate`. Any other failure is 500, so GitHub retries.
A stored delivery answers 200 `{ "outcome": "applied" }` or `{ "outcome": "ignored", "reason": ... }`, and logs one `github_delivery` line with the same outcome and reason.

## Board read
`GET /api/board` is the only read of the board and has no write method.
`GET /api/lanes` is the read behind the system page, also with no write method.
It sits behind `requireSession`, so a writer token gets 401 and no notes leave the worker.
`readLaneRows` (`src/worker/db/board.ts`) reads the lanes with a worktree, the one run lock and the run log rows that overlap today in Bangkok in one `db.batch`, and the pure `shapeLanes(rows, now)` returns the banner and the paused, deletable, stale and run log lists.
The running banner carries the `model` and `startedAt` of the holder lane's open run, or null when it has none.
`runLog` lists the runs that started today, ended today, or started earlier and are still open, newest start first, at most 100.
An ended run is `ended`; an open run is `running` while the lock holds a live lease for its lane, else `stale`.
The run log reads lane and project names on their own, because the lane list leaves out new lanes and lanes whose worktree is deleted.
It sits behind `requireSession`, so a writer token or a session of a former owner gets 401.
`readBoardRows` (`src/worker/db/board.ts`) runs one `db.batch`, which is one consistent snapshot, and filters every query with `inScope`.
The owner route passes the scope `{ kind: "all" }`.
It never selects spec text.
`shapeBoard` (`src/worker/board/shape-board.ts`) is a pure function from those rows to `{ projects, flagged, done, doneTotal }`:

- Every project is a row, ordered by name then id, even when it is empty.
- A backlog item with lanes leaves its column and becomes the group label of its tasks. It stays on the board only while it is flagged.
- Every flagged backlog item and task is pinned in `flagged`, and also stays in its column.
- Done and cancelled tasks go to `done`, newest finish first. Only the newest 50 are listed, and `doneTotal` counts them all. A flagged done task stays pinned in `flagged` even when it is older.
- Equal times are ordered by id, newest id first, so the order does not depend on row order.

The board read still loads every task, so it grows with the done tasks.

## Project and lane read
`GET /api/projects/:project` and `GET /api/projects/:project/lanes/:lane` are the reads behind the project and lane pages, with no write method and behind `requireSession`.
`PUT /api/projects/:project/repo` with `{ "repo": "owner/name" }` links the project to its GitHub repo, and `{ "repo": null }` or a blank repo clears it (`setProjectRepoSchema` in `src/shared/schemas/project-repo.ts`, `setProjectRepo` in `src/worker/db/projects.ts`).
The repo is trimmed and lowercased, then checked with `GITHUB_REPO_PATTERN`; a bad one answers 400 `VALIDATION_ERROR`, a repo another project has answers 409 `CONFLICT`, an unknown project 404 `NOT_FOUND`.
The write is one conditional update, so a repo another project holds is refused without hitting the unique index.
It changes only where later webhook deliveries go; lanes keep the repo they have.
A project is named by its slug.
A lane is named by its slug inside that project; only a lane with no slug is named by its id, and a slug match always wins.
A lane of another project is never found through this project, and every miss answers 404 `NOT_FOUND`.
`GET /api/projects/:project/lanes/:lane/tasks/:task` finds the task only inside that lane and project, and answers its timeline: its events, plus its stored times for a creation or move that has no event, plus its flag.
Each timeline entry has `actorRole`: the role that wrote the event (`github` for a webhook move), or null for an entry made from stored times or the flag.
The task page marks a `github` entry with the GitHub mark and "จาก GitHub"; any other role, known or not, shows nothing.
`src/worker/db/project-page.ts` reads the rows (one `db.batch` for the project's items, lanes and tasks), never the spec text.
The pure `shapeProjectPage`, `shapeLanePage` and `shapeTaskPage` (`src/worker/board/shape-project.ts`) shape them:

- A feature is a backlog item. It is done when it has at least one lane and every lane is merged or dropped. There is no column for it.
- A lane is waiting when one of its tasks is flagged, by the board's own flag check (`isFlagged` in `shape-board.ts`). A feature is waiting when its item is flagged or one of its lanes is waiting.
- The project's repos are its own `repo` when it has one; without one, its lanes' repos, once each, sorted, without the lanes that have none.
- A lane whose backlog item is not in the rows goes to `unfiledLanes`, so it cannot drop off the page.
- A lane summary and the lane page head have `isStale`, and a feature has `hasStale` when any of its lanes is stale. Both pages read the run lock for it.
- The counts are the board's columns for this project.
- Each lane page task has `checklist: { done, total }`, read with one `GROUP BY task_id` count for the lane. A task with no items has 0 of 0.
- The task page has `checklist`, its items in position order with `doneAt`, the tick time. The checklist events are on its timeline.

## Stale lanes
One rule decides stale everywhere: `isStale(lane, runner, now)` in `src/worker/board/shape-lanes.ts`.
A running lane that a claim started is stale unless the lock holds a live lease for it.
A claim sets the lane running and opens its run at the same instant, so a claim started the lane when its latest run started at or after its `state_at`; the reads get that start with `lastRunStartedAt` (`src/worker/db/lane-runs.ts`).
A lane the GitHub webhook set running has no run since its state changed and no lease to run out, so it is not stale for that.
A claimed run another claim superseded keeps its start time, so its lane still shows as stale.
An idle or paused lane is stale when it has unpushed commits and its last checkpoint is at least 24 hours old, or it has none.
A merged, dropped or new lane is never stale.
The system page, the project and lane pages and the overview all use it.

## Overview read
`GET /api/overview` (`src/worker/routes/overview.ts`) is the read behind the overview, behind `requireSession`, with no write method; a writer token gets 401.
`readOverviewRows` (`src/worker/db/overview.ts`) reads, in one `db.batch` and without joins: the projects, backlog items and lanes, the open or flagged tasks, the latest task move per project, the done tasks since the start of the 30-day window, the run lock and the open run rows.
It never selects spec text or lane notes.
The pure `shapeOverview(rows, now)` (`src/worker/board/shape-overview.ts`) returns:

- `projects`, by name: repos (the project's own `repo`, else its lanes' repos, as on the project page), the board's counts (`queue`, `spec`, `doing`, `pr`), every item of each column newest move first with an in-app `path`, `flagCount`, `hasPaused`, `isRunning` (from lane states), `hasStale` (the shared rule), `hasOpenPr`, `lastActivityAt`.
  No list is capped; the client filters and caps.
- `waiting`: every flag, newest first, with its project, its lane name for a task, its links and its `path`.
- `running`: the lane holding a live lease, with `model`, `attempt` and `startedAt` from its open run, or null.
  Here, in `paused` and on the system page, a lane's `repo` is its project's `repo`, else the one the lane stores.
- `paused`: the paused lanes, newest first, with the resume time while the usage block is ahead.
- `doneRecent`: done tasks of the last 30 Bangkok days, today included. `doneToday`: done tasks since Bangkok midnight.

Bangkok days come from `bangkokDayBounds` (`src/worker/board/bangkok-day.ts`), a fixed +07:00 offset.
Paths follow `src/shared/app-paths.ts`: `/p/<project>`, `/l/<lane slug, or id without one>`, `/t/<task>`, each part URL-encoded.

## Overview client
`src/client/overview/` renders `/`, the overview, for the signed-in owner only.
`useOverview` polls `GET /api/overview` every 30 seconds while the tab is visible and refetches on focus.
A failed refresh keeps the page on screen with the error above it.
A 401 invalidates the `me` query, so the route guard moves to Login.
The page shows five status tiles, the flags that wait on the owner, the lane that runs now and the paused lanes, and a project table.
A tile counts projects (flag, running, paused, stale, open PR); a click filters the table, one tile at a time.
"Needs attention" means a flag, a paused lane or a stale lane. An open PR or a run alone does not.
All filter state is in the query: `s` (`flag`, `run`, `limit`, `stale`, `pr`), `focus=1`, `q`, `project`, `repo` and `done` (`1`, `7` or `30`, default 7).
`parseFilters` reads it and falls back to the default for anything unknown.
The search matches the project name, its repos and every item title, because the overview carries full lists.
`done` only sets the window of the "finished" line at the bottom, counted from `doneRecent` in Bangkok days.
At 640px and below, CSS swaps the tiles and the table for a phone layout: a summary line, the newest flag, the running lane and an accordion of projects.
Projects with a flag start open, each shows at most five items of the chosen column, and the filters do not apply there.
Both layouts are in the page; CSS hides one.
Chat links render for https URLs without a user name or password, or for an OpenMausBot thread link (`openmausbot://thread/<thread uuid>?bot=<bot uuid>`), because the text comes from bots.
A thread link renders in place, without a new tab; other links that fail these rules render nothing.
PR links render only for https URLs without a user name or password.
Times show in Bangkok time. Relative ages use a clock (`useNow`) that ticks once a minute.
A link such as `/#overview-waiting` scrolls to the waiting section.

## Header and theme
`AppHeader` (`src/client/components/AppHeader.tsx`) is the top bar of every signed-in page: brand, the tabs for the overview, the project, the system page and settings, the time of the last successful fetch, the push control (`PushChoice`) and sign-out.
The projects tab can be followed only inside a project.
There is no theme choice: `ThemeProvider` follows the system light or dark setting, ignores any saved choice, and removes the `cairn-theme` key an older version saved.
`public/theme-init.js` sets the same theme before the first paint.

## System client
`src/client/system/` renders the system page at `/lanes`, for the signed-in owner only, behind the same guard as the overview.
`useLanes` polls `GET /api/lanes` like `useOverview`, with the same error and 401 handling; the page uses `AppHeader` and the `.em-*` styles.
The page shows, in order: a link to the waiting section on the overview, the dark run lock panel, the paused and stale tables side by side, the deletable worktrees, and today's run log.
The lock panel shows who holds the lock (or that it is free, or blocked until the limit resets) and three numbers: minutes before the lock expires, the count of paused lanes, and the limit reset time.
There is no lock queue, so the second number counts paused lanes and is labelled so.
A run log row shows a duration only when the run ended; its result badge comes from `status` and `reason`.
The lanes payload has no project or lane slug, so rows are plain text and do not link to the lane pages.
Below 640px each table row stacks into labelled lines (the `data-label` of each cell).
Each table has a line when it is empty, and all times show in Bangkok time.
The done heading shows `doneTotal`, and a line says so when only the latest are listed.

## Settings client
`src/client/settings/` renders the settings page at `/settings`, for the signed-in owner only, behind the same guard as the overview.
`useWriterTokens` reads `GET /api/settings/tokens` with the same error and 401 handling as `useLanes`, without polling.
The page has the issue form, the active tokens, the revoked tokens and each project's GitHub repo.
The form checks the name with `WRITER_TOKEN_NAME_PATTERN` and builds the body with `issueWriterTokenSchema` (both in `src/shared`), and shows the project picker only for a coordinator or engineer.
A coordinator or engineer with no projects can be issued or saved, with a warning.
The plain token is shown once, in a panel outside the form, and lives only in that panel's React state.
The issue mutation has `gcTime: 0` and is reset when the panel closes, so the answer that holds the token leaves the React Query cache at once; it is never put in a query key, the URL or storage.
Each active coordinator or engineer row has an inline project editor that sends the full new list; every row has an inline revoke confirm.
Every mutation refetches the list when it settles, so a 404 or 409 from a stale row refreshes the page, and its Thai error stays on screen after the row moves.
Each project row has an inline repo editor: it checks the repo with `setProjectRepoSchema` before sending, saves through `PUT /api/projects/:project/repo`, and has a button to clear a repo that is set.
A 409 says another project has the repo, a 400 says the repo is not `owner/name`, in Thai.

## Project and lane client
`src/client/project/` renders `/p/:project` and `/p/:project/l/:lane`, for the signed-in owner only.
They poll like the overview, and a 404 shows a not-found page.
Links encode each path part with `encodeURIComponent`; a lane without a slug is linked by its id and labelled as having no identity.
The project page has three views in the `tab` query: open features (rows open in place to show their lanes), every lane, and done features.
A feature with a stale lane shows a danger badge "เลนค้าง"; a stale lane row shows "ค้าง" (no age: the payload has none); the lane page head shows "เลนค้าง" next to the state badge.
Task rows show "ยังไม่มี checklist" until checklists exist.
The pages use the Everymeet look from the redesign: `src/client/styles/everymeet.css` sets its tokens as `--em-*` on the `.em` wrapper only, so the app's own tokens stay as they are.
A deep link reloads like any page: `run_worker_first` covers only `/api/*`, so the asset handler serves `index.html` (`src/shared/spa-fallback.test.ts` checks the config).

## Push
- `GET /api/push/public-key` returns the VAPID public key.
- `POST /api/push/subscribe` saves or updates a browser subscription. An endpoint belongs to one browser, so it is updated in place.
- `DELETE /api/push/subscribe` removes the owner's subscription for an endpoint.
- `src/worker/push/send-push.ts` encrypts a payload (aes128gcm) and posts it to the push service with a VAPID header. It posts with a 10 second timeout.
- The client side is `use-browser-push` and `push-message`, and `sw.ts` shows the notification and opens the app path.
- The header of every signed-in page has a button (`PushChoice`) to turn push on or off for this device. It shows only a reason where push cannot work.
- `scripts/generate-vapid-keys.ts` makes a key pair.

`raise_flag` answers `raised` exactly once per flag, because it is one conditional update.
Only that outcome sends a push, for a backlog item or a task and for any writer role.
`already_raised`, `not_found` and `clear_flag` send nothing.
The tool does not wait for the push: it hands the send to `waitUntil` and answers at once.
`src/worker/push/notify-flag.ts` sends to the subscriptions of the user whose email is `OWNER_EMAIL` (case-insensitive), never to a previous owner's.
The title is "รอคุณ: <card title>", the body is the flag reason cut to 200 code points, and the url is `/`.
Devices are sent in parallel, and one failing device does not stop the others.
A 404 or 410 from the push service deletes that subscription row.
Any other failure keeps the row and is logged with a fixed line and the status, never the endpoint, reason or title.
There is no retry: a failed push is only logged, and the flag is already saved.
Missing VAPID settings are logged once, and the flag is still raised.
Signing out does not unsubscribe the device, so the owner keeps getting pushes there until push is turned off.

Follow-up: allow only known push hosts before sending, because the endpoint comes from the browser.

## CI
`.github/workflows/ci.yml` runs on pull requests into `develop` or `feature/**`, and on pushes to `develop`.
It runs `bun install --frozen-lockfile`, then `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build`.
It uses no secrets and does not deploy.
