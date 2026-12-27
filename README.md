# Cairn

Cairn is a single-owner, read-only board for every project.
Only the owner signs in.
The UI is Thai only.

> **Status: shell, the MCP write path and the board.**
> Sign-in, password reset and push work, and the app follows the system light or dark setting.
> Bots can write the board data through the MCP server at `/api/mcp`, see [docs/MCP.md](docs/MCP.md).
> The owner reads the overview at `/` and the system page at `/lanes`, and the page header links between them.
> The owner issues, binds and revokes the bots' writer tokens, and links each project to its GitHub repo, on the settings page at `/settings`.
> Each project has a page at `/p/<project slug>` and each lane at `/p/<project slug>/l/<lane slug>`.
> Bots of every role can read lanes and tasks over MCP.
> The owner gets a web push when a bot raises a flag, and turns push on or off per device in the page header.

Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Rules for coding agents: [AGENTS.md](AGENTS.md).

## Local setup

You need Bun and Node (versions are in `.bun-version` and `.node-version`).

1. `bun install`
2. `cp .dev.vars.example .dev.vars`, then fill it in.
   - `BETTER_AUTH_SECRET`: any long random string.
   - `OWNER_EMAIL`: the one email that can sign in.
   - Turnstile test keys that always pass are listed in the example file.
   - Leave `RESEND_API_KEY` empty: the email link is logged to the dev server console instead.
3. `bun run db:migrate:local`
4. `bun run dev`

Never commit `.dev.vars`.

## Owner account

There is no sign-up route.
The owner account is created the first time the owner asks for a password reset:

1. Open `/forgot-password` and enter the `OWNER_EMAIL` address.
2. Open the reset link (in dev it is logged to the console).
3. Set a password, then sign in at `/login`.

A reset request for any other email does nothing visible.

## Commands

- `bun run dev` - dev server
- `bun run typecheck` - TypeScript
- `bun run lint` - Biome
- `bun run test` - Vitest (Worker tests run on the Workers runtime)
- `bun run test:e2e` - Playwright smoke test against the local D1
- `bun run build` - production build
- `bun run db:generate` - generate a Drizzle migration after a schema change
- `bun run db:migrate:local` - apply migrations to the local D1
- `bun run cf-typegen` - regenerate `worker-configuration.d.ts`
- `bun run writer-token -- issue|bind|revoke ...` - manage bot tokens, local database unless you pass `--remote` (see [docs/MCP.md](docs/MCP.md))
- `bun run icons:generate` - regenerate the app icons

## Production

Cairn runs at https://cairn.eukron.com as the Worker `cairn` with its own D1 database `cairn`.
There is no deploy workflow: deploy by hand with `bun run build`, `wrangler d1 migrations apply cairn --remote`, then `wrangler deploy`.
The Worker needs these secrets, set with `wrangler secret put`:
`BETTER_AUTH_SECRET`, `OWNER_EMAIL`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GITHUB_WEBHOOK_SECRET`.
`scripts/generate-vapid-keys.ts` makes the VAPID key pair.

### GitHub webhook
The board follows each linked repo's branches and pull requests through `POST /api/github/webhook` (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#github-webhook)).

1. Make a long random secret (e.g. `openssl rand -hex 32`) and set it with `wrangler secret put GITHUB_WEBHOOK_SECRET`. Without it every delivery answers 500.
2. Link the repo to its project: set it as `owner/name` in the project's row under "รีโป GitHub ของโปรเจกต์" on the settings page, or pass `repo` to `create_project` (see [docs/MCP.md](docs/MCP.md)).
3. On the repo, add a webhook: payload URL `https://<your host>/api/github/webhook`, content type `application/json`, the same secret, and the events "Pushes" and "Pull requests".
   From the command line, `gh api repos/<owner>/<name>/hooks --input hook.json` with a `hook.json` you keep out of git, so the secret is never a command argument.
4. GitHub sends a `ping` first; the hook shows it answered 200.
