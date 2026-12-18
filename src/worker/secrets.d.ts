// Secrets and plain vars read from .dev.vars locally and Worker secrets in production.
// Declared by hand so the types do not depend on a local .dev.vars file.
// APP_ENV and BETTER_AUTH_URL are not here: they are vars in wrangler.jsonc, so `bun run cf-typegen` declares them.
interface CairnSecrets {
  BETTER_AUTH_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** When unset, emails are logged instead of sent (dev, tests, CI). */
  RESEND_API_KEY?: string;
  /** The one person who can sign in. Parsed by src/worker/auth/owner.ts; a Worker secret, never in wrangler.jsonc. */
  OWNER_EMAIL?: string;
  /** Sender address for auth emails, e.g. no-reply@mail.eukron.com. Never hard-code it. */
  EMAIL_FROM?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** The secret of the GitHub webhooks that call /api/github/webhook. When unset, every delivery is refused with 500. */
  GITHUB_WEBHOOK_SECRET?: string;
}

// Both Env types: the global one (Hono's c.env) and Cloudflare.Env (cloudflare:test, cloudflare:workers).
interface Env extends CairnSecrets {}
declare namespace Cloudflare {
  interface Env extends CairnSecrets {}
}
