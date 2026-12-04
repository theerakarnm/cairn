# Architecture

Cairn is one Cloudflare Worker.
Hono serves the API under `/api/*`.
The React and Vite client is served as static assets by the same Worker.

Only the shell exists today.
The MCP server, the board tables, the board UI and flag push are planned for later lanes.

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
| `/api/push/*` | signed-in owner |

## Auth rules
- One owner. The only email that can sign in is the `OWNER_EMAIL` secret. If it is missing or malformed, auth requests fail with 500.
- Sign-up is disabled. A database hook refuses to create any user other than the owner.
- The owner account is created by the first password reset request for `OWNER_EMAIL`. A reset request for any other email does nothing.
- Sign-in for any other email gets the same answer as a wrong password, and takes about the same time.
- `/api/auth/request-password-reset` needs a valid Turnstile token in the `x-turnstile-token` header.
- `requireSession` guards the routes under `/api` except auth, health and config. It accepts only a session of the current owner email, then applies the per-user API rate limit.
- Cookies are `httpOnly`, `secure`, `sameSite=lax`.
- Rate limits are Workers Rate Limiting bindings: `RATE_LIMIT_AUTH` is 20 requests per minute per IP, `RATE_LIMIT_API` is 120 per minute per user.
- The client guards routes with `SignedInOnly` and `SignedOutOnly` (`src/client/auth/guards.tsx`).

## Tables
Timestamps are UTC epoch milliseconds set by the server.

- Better Auth tables: `user`, `session`, `account`, `verification` (`src/worker/db/auth-schema.ts`).
- `push_subscriptions`: `id`, `user_id` (cascade delete), `endpoint` (unique), `p256dh`, `auth`, `created_at`.

The board tables are planned.

## Push plumbing
- `GET /api/push/public-key` returns the VAPID public key.
- `POST /api/push/subscribe` saves or updates a browser subscription. An endpoint belongs to one browser, so it is updated in place.
- `DELETE /api/push/subscribe` removes the owner's subscription for an endpoint.
- `src/worker/push/send-push.ts` encrypts a payload (aes128gcm) and posts it to the push service with a VAPID header. Nothing calls it yet.
- The client side is `use-browser-push` and `push-message`, and `sw.ts` shows the notification and opens the app path.
- `scripts/generate-vapid-keys.ts` makes a key pair.

Sending flag pushes is planned.

## CI
`.github/workflows/ci.yml` runs on pull requests into `develop` or `feature/**`, and on pushes to `develop`.
It runs `bun install --frozen-lockfile`, then `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build`.
It uses no secrets and does not deploy.
