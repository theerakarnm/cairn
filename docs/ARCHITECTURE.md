# Architecture

Cairn is one Cloudflare Worker.
Hono serves the API under `/api/*`.
The React and Vite client is served as static assets by the same Worker.

The shell, the MCP write path, the board read API, the board UI and flag push exist today.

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
| `/api/projects/:project`, `/api/projects/:project/lanes/:lane`, `/api/projects/:project/lanes/:lane/tasks/:task` | signed-in owner, `GET` only |
| `/api/push/*` | signed-in owner |
| `/api/mcp` | bot with a writer token, see [MCP.md](MCP.md) |

## Auth rules
- One owner. The only email that can sign in is the `OWNER_EMAIL` secret. If it is missing or malformed, auth requests fail with 500.
- Sign-up is disabled. A database hook refuses to create any user other than the owner.
- The owner account is created by the first password reset request for `OWNER_EMAIL`. A reset request for any other email does nothing.
- Sign-in for any other email gets the same answer as a wrong password, and takes about the same time.
- `/api/auth/request-password-reset` needs a valid Turnstile token in the `x-turnstile-token` header.
- `requireSession` guards the routes under `/api` except auth, health, config and `/api/mcp`. It accepts only a session of the current owner email, then applies the per-user API rate limit.
- Cookies are `httpOnly`, `secure`, `sameSite=lax`.
- Rate limits are Workers Rate Limiting bindings: `RATE_LIMIT_AUTH` is 20 requests per minute per IP, `RATE_LIMIT_API` is 120 per minute per key: the signed-in user, or for `/api/mcp` the IP and the writer.
- The client guards routes with `SignedInOnly` and `SignedOutOnly` (`src/client/auth/guards.tsx`).

## Tables
Timestamps are UTC epoch milliseconds set by the server.

- Better Auth tables: `user`, `session`, `account`, `verification` (`src/worker/db/auth-schema.ts`).
- `push_subscriptions`: `id`, `user_id` (cascade delete), `endpoint` (unique), `p256dh`, `auth`, `created_at`.

Board tables (`src/worker/db/schema.ts`):

- `projects`: `id`, `name`, `slug` (unique), `created_at`.
- `backlog_items`: `project_id`, `title`, `spec`, `column` (`queue` or `spec`), `chat_url`, the flag fields, `moved_at`, `created_at`.
- `lanes`: `backlog_item_id`, `project_id` (copied from the backlog item), `name`, `created_at`, and the nullable worktree fields `slug` (unique per project when set), `repo`, `branch`, `worktree_path`, `state` (`new`, `running`, `paused_usage_limit`, `idle`, `merged`, `dropped`, or null on an old row), `state_at`, `last_wip_sha`, `last_wip_at`, `dirty_files`, `unpushed_commits`, `notes`, `model`, `effort`, `attempts`, `pr_url`, `worktree_deleted_at`.
- `runner`: one row with `id = 1`, holding the machine-wide run lock: `lane_id`, `holder`, `lease_expires_at`, `blocked_until`, `blocked_reason`.
- `tasks`: `lane_id`, `project_id` (copied from the lane), `title`, `description` (nullable), `status` (`in_progress`, `pr_open`, `done`, `cancelled`), `pr_url`, `finished_at`, `chat_url`, the flag fields, `moved_at`, `created_at`, `checklist_rev` (0 on a new or old task).
- `task_checklist_items`: `task_id`, `position` (from 0, in list order), `text`, `done_at` and `done_by_role` (both null until the item is ticked, then both set; a `CHECK` keeps them together).
  Old tasks have no items.
- `task_events`: `task_id`, `kind` (`created`, `pr_opened`, `pr_updated`, `finished`, `cancelled`, `updated`, `checklist_set`, `checklist_ticked`), `at`, `actor_role` (the writer's role), `note` (the changed field names of an `updated` event, the item count of a `checklist_set` event, the item's place of a `checklist_ticked` event; never any text).
  Each event is written in the same `db.batch` as its change, under the same `WHERE`, so it exists exactly when the change happened.
  `kind` and `actor_role` have no `CHECK`, so a new kind needs no table rebuild; the writers only use the listed values.
  Tasks made before this table existed have no events.
- `writer_tokens`: `name`, `role` (`front_desk`, `ba`, `coordinator`, `engineer`), `token_hash` (unique), `created_at`, `revoked_at`. One active token per name.
- `writer_token_projects`: the projects a coordinator or engineer token is bound to.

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
`src/worker/db/checklists.ts` writes checklists.
`set_checklist` reads the items and `checklist_rev`, plans the change with the pure `planChecklist`, then writes it in one `db.batch`: the event first, then the moves, the delete of every unticked item and the inserts, and last a bump of `checklist_rev`.
Every statement requires the rev it read, so a replace or a tick in between makes the whole batch write nothing and the tool answers `conflict`.
`tick_item` ticks in one `db.batch` (event, rev bump, tick), each statement requiring the item to be unticked and the runner row to hold the task's lane for this token name with an unexpired lease.
Details and operator steps: [MCP.md](MCP.md).

## Board read
`GET /api/board` is the only read of the board and has no write method.
`GET /api/lanes` is the read behind the lanes page, also with no write method.
It sits behind `requireSession`, so a writer token gets 401 and no notes leave the worker.
`readLaneRows` (`src/worker/db/board.ts`) reads the lanes with a worktree and the one run lock in one `db.batch`, and the pure `shapeLanes(rows, now)` returns the banner and the paused, deletable and stale lists.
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
A project is named by its slug.
A lane is named by its slug inside that project; only a lane with no slug is named by its id, and a slug match always wins.
A lane of another project is never found through this project, and every miss answers 404 `NOT_FOUND`.
`GET /api/projects/:project/lanes/:lane/tasks/:task` finds the task only inside that lane and project, and answers its timeline: its events, plus its stored times for a creation or move that has no event, plus its flag.
`src/worker/db/project-page.ts` reads the rows (one `db.batch` for the project's items, lanes and tasks), never the spec text.
The pure `shapeProjectPage`, `shapeLanePage` and `shapeTaskPage` (`src/worker/board/shape-project.ts`) shape them:

- A feature is a backlog item. It is done when it has at least one lane and every lane is merged or dropped. There is no column for it.
- A lane is waiting when one of its tasks is flagged, by the board's own flag check (`isFlagged` in `shape-board.ts`). A feature is waiting when its item is flagged or one of its lanes is waiting.
- The project's repos are its lanes' repos, once each, sorted, without the lanes that have none.
- A lane whose backlog item is not in the rows goes to `unfiledLanes`, so it cannot drop off the page.
- The counts are the board's columns for this project.
- Each lane page task has `checklist: { done, total }`, read with one `GROUP BY task_id` count for the lane. A task with no items has 0 of 0.
- The task page has `checklist`, its items in position order with `doneAt`, the tick time. The checklist events are on its timeline.

## Board client
`src/client/board/` renders the board.
`useBoard` polls every 30 seconds while the tab is visible and refetches on focus.
A failed refresh keeps the board on screen with the error above it.
A 401 invalidates the `me` query, so the route guard moves to Login.
Chat links render for https URLs without a user name or password, or for an OpenMausBot thread link (`openmausbot://thread/<thread uuid>?bot=<bot uuid>`), because the text comes from bots.
A thread link renders in place, without a new tab; other links that fail these rules render nothing.
PR links render only for https URLs without a user name or password.
Finish times show in Bangkok time.
Both pages share one layout (`AppShell`), and its header links between `/` and `/lanes`.
A task card shows its worktree path and how long ago its last checkpoint was, when the lane has them.
The age uses a clock (`useNow`) that ticks once a minute.
A link such as `/#board-flagged` scrolls the board to the waiting section.

## Lanes client
`src/client/lanes/` renders `/lanes`, for the signed-in owner only, behind the same guard as the board.
`useLanes` polls `GET /api/lanes` like `useBoard`, with the same error and 401 handling.
The page shows, in order, the run lock banner, a link to the waiting section on the board, and the paused, deletable and stale lists.
Each list has a count in its heading and a line when it is empty.
All times show in Bangkok time.
The done heading shows `doneTotal`, and a line says so when only the latest are listed.

## Project and lane client
`src/client/project/` renders `/p/:project` and `/p/:project/l/:lane`, for the signed-in owner only.
They poll like the board, and a 404 shows a not-found page.
Links encode each path part with `encodeURIComponent`; a lane without a slug is linked by its id and labelled as having no identity.
The project page has three views in the `tab` query: open features (rows open in place to show their lanes), every lane, and done features.
Task rows show "ยังไม่มี checklist" until checklists exist.
The pages use the Everymeet look from the redesign: `src/client/styles/everymeet.css` sets its tokens as `--em-*` on the `.em` wrapper only, so the app's own tokens stay as they are.
A deep link reloads like any page: `run_worker_first` covers only `/api/*`, so the asset handler serves `index.html` (`src/shared/spa-fallback.test.ts` checks the config).

## Push
- `GET /api/push/public-key` returns the VAPID public key.
- `POST /api/push/subscribe` saves or updates a browser subscription. An endpoint belongs to one browser, so it is updated in place.
- `DELETE /api/push/subscribe` removes the owner's subscription for an endpoint.
- `src/worker/push/send-push.ts` encrypts a payload (aes128gcm) and posts it to the push service with a VAPID header. It posts with a 10 second timeout.
- The client side is `use-browser-push` and `push-message`, and `sw.ts` shows the notification and opens the app path.
- The board page header has a control (`PushChoice`) to turn push on or off for this device. It shows only a reason where push cannot work.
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
