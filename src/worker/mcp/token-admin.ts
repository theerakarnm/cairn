import { v7 as uuidv7 } from "uuid";
import { isBoundRole, WRITER_ROLES, type WriterRole } from "../../shared/writer-roles";
import { generateToken, hashToken } from "./token";

/** Runs one SQL statement and returns its rows. A write reports what it changed with `RETURNING`, because wrangler does not give a row count. */
export type SqlRunner = (sql: string) => Promise<readonly Record<string, unknown>[]>;

/** A mistake by the operator, with a message that says what to fix. */
export class TokenAdminError extends Error {}

// wrangler has no bind parameters, so every value is checked against a strict charset before it goes into SQL text.
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function checkName(name: string) {
  if (!NAME_PATTERN.test(name)) throw new TokenAdminError("The name may only use letters, digits, '_', '.' and '-', and must be 1-64 characters.");
}

function checkRole(role: string): WriterRole {
  const known = WRITER_ROLES.find((candidate) => candidate === role);
  if (!known) throw new TokenAdminError(`The role must be one of: ${WRITER_ROLES.join(", ")}.`);
  return known;
}

function checkSlugs(slugs: readonly string[]) {
  for (const slug of slugs) {
    if (slug.length > 64 || !SLUG_PATTERN.test(slug)) throw new TokenAdminError(`"${slug}" is not a valid project slug.`);
  }
  return [...new Set(slugs)];
}

function inList(values: readonly string[]) {
  return values.map((value) => `'${value}'`).join(", ");
}

async function requireKnownProjects(run: SqlRunner, slugs: readonly string[]) {
  if (slugs.length === 0) return;
  const rows = await run(`SELECT slug FROM projects WHERE slug IN (${inList(slugs)})`);
  const known = new Set(rows.map((row) => row.slug));
  const unknown = slugs.filter((slug) => !known.has(slug));
  if (unknown.length > 0) throw new TokenAdminError(`Unknown project slug: ${unknown.join(", ")}. Nothing was changed.`);
}

async function bindProjects(run: SqlRunner, name: string, slugs: readonly string[]) {
  await run(`INSERT OR IGNORE INTO writer_token_projects (token_id, project_id)
    SELECT writer_tokens.id, projects.id FROM writer_tokens, projects
    WHERE writer_tokens.name = '${name}' AND writer_tokens.revoked_at IS NULL AND projects.slug IN (${inList(slugs)})`);
}

// A bindable token with no projects is valid, because `bind` adds them later, but it is almost always a slip.
function unboundWarning(role: WriterRole) {
  return `Warning: this ${role} token is not bound to any project, so it can do nothing until you run \`bind\`.`;
}

/** Adds an active token and returns the plain token (it is not stored anywhere and cannot be read again), plus a warning to show the operator, if any. */
export async function issueWriterToken(run: SqlRunner, input: { name: string; role: string; projectSlugs: readonly string[] }) {
  checkName(input.name);
  const role = checkRole(input.role);
  const slugs = checkSlugs(input.projectSlugs);
  if (slugs.length > 0 && !isBoundRole(role)) throw new TokenAdminError("Only a coordinator or engineer token can be bound to projects.");
  await requireKnownProjects(run, slugs);

  const token = generateToken();
  const inserted = await run(`INSERT INTO writer_tokens (id, name, role, token_hash, created_at)
    SELECT '${uuidv7()}', '${input.name}', '${role}', '${await hashToken(token)}', ${Date.now()}
    WHERE NOT EXISTS (SELECT 1 FROM writer_tokens WHERE name = '${input.name}' AND revoked_at IS NULL)
    RETURNING id`);
  if (inserted.length !== 1) throw new TokenAdminError(`An active token named "${input.name}" already exists. Revoke it first.`);

  if (slugs.length > 0) {
    try {
      await bindProjects(run, input.name, slugs);
    } catch (error) {
      // The token was never shown, so an active token without its projects must not stay behind.
      await run(`UPDATE writer_tokens SET revoked_at = ${Date.now()} WHERE id = '${inserted[0]?.id}'`);
      throw error;
    }
  }
  const warning = isBoundRole(role) && slugs.length === 0 ? unboundWarning(role) : null;
  return { token, warning };
}

/** Gives an active coordinator or engineer token access to more projects. Slugs it already has are ignored. */
export async function bindWriterToken(run: SqlRunner, input: { name: string; projectSlugs: readonly string[] }) {
  checkName(input.name);
  const slugs = checkSlugs(input.projectSlugs);
  if (slugs.length === 0) throw new TokenAdminError("Give at least one project slug.");

  const rows = await run(`SELECT role FROM writer_tokens WHERE name = '${input.name}' AND revoked_at IS NULL`);
  if (rows.length === 0) throw new TokenAdminError(`No active token named "${input.name}".`);
  const role = rows[0]?.role;
  if (typeof role !== "string" || !isBoundRole(role)) throw new TokenAdminError("Only a coordinator or engineer token can be bound to projects.");
  await requireKnownProjects(run, slugs);
  await bindProjects(run, input.name, slugs);
}

/** Stops a token working. Its next request is refused. */
export async function revokeWriterToken(run: SqlRunner, input: { name: string }) {
  checkName(input.name);
  const revoked = await run(`UPDATE writer_tokens SET revoked_at = ${Date.now()} WHERE name = '${input.name}' AND revoked_at IS NULL RETURNING id`);
  if (revoked.length !== 1) throw new TokenAdminError(`No active token named "${input.name}".`);
}
