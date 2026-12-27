# AGENTS.md

Instructions for any AI coding agent working in this repo.
`CLAUDE.md` points here; this file is the single source of truth.

## What this is
Cairn is a single-owner, read-only board for every project.
See [README.md](README.md) for setup and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works.
The MCP server, the board tables, the board read API (`/api/board`) and the board UI are built.
The flag push (one web push to the owner per newly raised flag) is built too.
The GitHub webhook (`/api/github/webhook`) that moves lanes and tasks from pushes and pull requests is built.
Do not describe anything as existing that is not built.

## Rules
- Single owner: one account, set by `OWNER_EMAIL`. There is no sign-up route and there must never be one.
- Bots write to the board only through the MCP server (`/api/mcp`, see [docs/MCP.md](docs/MCP.md)). The only other write path is the signed GitHub webhook; add no third one.
- This repo is public. No client names, client data, secrets or `.dev.vars` values in code, tests, docs or commits.
- Do not deploy, create Cloudflare resources or run `wrangler deploy` without the owner's own words saying so.
- Do not swap a part of the stack or add a service without the owner's say-so.
- All user-facing text is Thai and lives in `src/client/i18n/th.json`. No hard-coded strings in components.
- Never edit generated files by hand: `worker-configuration.d.ts`, `drizzle/` output, `bun.lock`.

## Git workflow
- `main` - stable; never push or commit to it directly.
- `develop` - integration branch for finished features.
- A feature branches from `develop` as `feature/<name>`.
- Its lanes branch from the feature branch as `lane/<name>-<lane>` and open PRs into the feature branch.
- The feature branch opens one PR into `develop`.
- A one-lane fix that is not a feature branches from `develop` and opens its PR into `develop`.
- CI runs on PRs into `develop` and `feature/**`.
- One feature per PR. Small, reviewable commits with clear messages.
- Never commit secrets. Commit an example file instead.

## Definition of done
- `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build` pass.
- README and `docs/ARCHITECTURE.md` updated if setup or behavior changed.
