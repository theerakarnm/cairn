# MCP server

Bots write the board only through one remote MCP server on the Worker.
There is no REST write API.
The owner's browser session never authorizes it.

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
| `create_project(name, slug)` | yes | | | |
| `create_backlog_item(project_id, title, chat_url)` | yes | | | |
| `write_spec(backlog_item_id, spec)` | yes | yes | | |
| `create_lane(backlog_item_id, name)` | | | yes | |
| `create_task(lane_id, title, chat_url)` | | | yes | |
| `open_pr(task_id, pr_url)` | | | yes | |
| `finish_task(task_id)`, `cancel_task(task_id)` | | | yes | |
| `raise_flag(target, reason, chat_url)` | yes | yes | yes | |
| `clear_flag(target)` | yes | | | |
| `list_projects`, `get_project(project_id)`, `get_backlog_item(backlog_item_id)` | yes | yes | yes | yes |

- `target` is `{ "kind": "backlog_item" | "task", "id": "..." }`.
- A coordinator or engineer works only in the projects bound to its token. An id from another project answers `not_found`, the same as an id that does not exist.
- `write_spec` sets the text and moves the item from `queue` to `spec`.
- `open_pr` moves a task from `in_progress` to `pr_open`. Repeating it with the same URL changes nothing. A new URL replaces the URL.
- `finish_task` and `cancel_task` work from `in_progress` or `pr_open`. Repeating the same ending changes nothing. Switching between done and cancelled is a `conflict`.
- `raise_flag` answers `raised` or `already_raised`. An existing flag and its reason are never overwritten.
- Only `raised` sends the owner a web push. The tool answers without waiting for it, and a failed push never changes the answer.
- Finishing or cancelling a task does not clear its flag.
- `get_project` lists backlog items without spec text, lanes, and the tasks that are open or flagged. `get_backlog_item` includes the spec text.
- Refusals are tool errors with a stable code: `not_found`, `conflict` or `internal_error`.
- Limits: names 100, titles 200, flag reasons 500, specs 20000 characters. Chat links are https URLs (with no user name or password) or `openmausbot://thread/<thread uuid>?bot=<bot uuid>`, and PR links are https URLs (with no user name or password). Both are at most 2048 characters. Slugs match `^[a-z0-9]+(-[a-z0-9]+)*$` and are at most 64 characters. Unknown arguments are refused.

## Token setup
Tokens are made with `scripts/writer-token.ts`.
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
3. Issue each coordinator or engineer token with its project slugs, or issue it first and `bind` it later.
4. Day one: the front desk creates backlog items for the open work first, because coordinators cannot create them.

## Revoking
`bun run writer-token -- revoke <name>` stops the token on its next request.
Issue a new token under the same name afterwards if the bot needs one.
