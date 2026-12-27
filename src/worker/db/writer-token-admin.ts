import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { WriterTokenList, WriterTokenProject, WriterTokenView } from "../../shared/schemas/writer-tokens";
import { isBoundRole, type WriterRole } from "../../shared/writer-roles";
import type { Db } from "./client";
import { projects, writerTokenProjects, writerTokens } from "./schema";

// Explicit columns, so token_hash can never reach a response.
const TOKEN_COLUMNS = {
  id: writerTokens.id,
  name: writerTokens.name,
  role: writerTokens.role,
  createdAt: writerTokens.createdAt,
  revokedAt: writerTokens.revokedAt,
};

const BINDING_COLUMNS = { tokenId: writerTokenProjects.tokenId, id: projects.id, name: projects.name, slug: projects.slug };

type TokenRow = Omit<WriterTokenView, "projects">;
type BindingRow = WriterTokenProject & { tokenId: string };

/** The one shape every token response uses. */
function toView(row: TokenRow, bindings: readonly BindingRow[]): WriterTokenView {
  const own = bindings.filter((binding) => binding.tokenId === row.id).map(({ id, name, slug }) => ({ id, name, slug }));
  return { ...row, projects: isBoundRole(row.role) ? own : "all" };
}

function selectBindings(db: Db, where?: SQL) {
  return db
    .select(BINDING_COLUMNS)
    .from(writerTokenProjects)
    .innerJoin(projects, eq(projects.id, writerTokenProjects.projectId))
    .where(where)
    .orderBy(asc(projects.name), asc(projects.id));
}

/** Active tokens newest first, then revoked ones last revoked first. */
export async function listWriterTokens(db: Db): Promise<WriterTokenList> {
  const [active, revoked, bindings, everyProject] = await db.batch([
    db.select(TOKEN_COLUMNS).from(writerTokens).where(isNull(writerTokens.revokedAt)).orderBy(desc(writerTokens.createdAt), desc(writerTokens.id)),
    db.select(TOKEN_COLUMNS).from(writerTokens).where(isNotNull(writerTokens.revokedAt)).orderBy(desc(writerTokens.revokedAt), desc(writerTokens.id)),
    selectBindings(db),
    db.select({ id: projects.id, name: projects.name, slug: projects.slug, repo: projects.repo }).from(projects).orderBy(asc(projects.name), asc(projects.id)),
  ]);
  return { active: active.map((row) => toView(row, bindings)), revoked: revoked.map((row) => toView(row, bindings)), projects: everyProject };
}

/** One token with its projects, or null when there is no such id. */
export async function readWriterToken(db: Db, id: string): Promise<WriterTokenView | null> {
  const [[row], bindings] = await db.batch([
    db.select(TOKEN_COLUMNS).from(writerTokens).where(eq(writerTokens.id, id)),
    selectBindings(db, eq(writerTokenProjects.tokenId, id)),
  ]);
  return row ? toView(row, bindings) : null;
}

async function allProjectsExist(db: Db, projectIds: readonly string[]) {
  const wanted = [...new Set(projectIds)];
  if (wanted.length === 0) return true;
  const found = await db.selectDistinct({ id: projects.id }).from(projects).where(inArray(projects.id, wanted));
  return found.length === wanted.length;
}

/** Binds by token id and only while the token is active, so a revoke in between binds nothing. */
function bindActiveToken(db: Db, tokenId: string, projectIds: readonly string[]) {
  return db.insert(writerTokenProjects).select(
    db
      .select({ tokenId: writerTokens.id, projectId: projects.id })
      .from(writerTokens)
      .innerJoin(projects, inArray(projects.id, [...projectIds]))
      .where(and(eq(writerTokens.id, tokenId), isNull(writerTokens.revokedAt))),
  );
}

export type CreateWriterTokenRowResult = { outcome: "created"; id: string } | { outcome: "name_taken" } | { outcome: "unknown_projects" };

type CreateInput = { name: string; role: WriterRole; tokenHash: string; projectIds: readonly string[] };

/** Stores a new active token and its projects in one batch. The active-name unique index decides a name clash. */
export async function createWriterTokenRow(db: Db, input: CreateInput): Promise<CreateWriterTokenRowResult> {
  if (!(await allProjectsExist(db, input.projectIds))) return { outcome: "unknown_projects" };
  const id = uuidv7();
  const insertToken = db
    .insert(writerTokens)
    .values({ id, name: input.name, role: input.role, tokenHash: input.tokenHash, createdAt: Date.now() })
    .onConflictDoNothing()
    .returning({ id: writerTokens.id });
  const [inserted] = await db.batch([insertToken, ...(input.projectIds.length > 0 ? [bindActiveToken(db, id, input.projectIds)] : [])]);
  return inserted.length === 1 ? { outcome: "created", id } : { outcome: "name_taken" };
}

export type ReplaceTokenProjectsResult = { outcome: "replaced" } | { outcome: "not_found" } | { outcome: "not_bindable" } | { outcome: "unknown_projects" };

/** Makes `projectIds` the whole list of an active coordinator or engineer token's projects. */
export async function replaceTokenProjects(db: Db, tokenId: string, projectIds: readonly string[]): Promise<ReplaceTokenProjectsResult> {
  const [token] = await db
    .select({ role: writerTokens.role })
    .from(writerTokens)
    .where(and(eq(writerTokens.id, tokenId), isNull(writerTokens.revokedAt)));
  if (!token) return { outcome: "not_found" };
  if (!isBoundRole(token.role)) return { outcome: "not_bindable" };
  if (!(await allProjectsExist(db, projectIds))) return { outcome: "unknown_projects" };

  // A revoked token keeps its bindings, as with the CLI, so the delete also waits for an active token.
  const stillActive = exists(
    db
      .select({ one: sql`1` })
      .from(writerTokens)
      .where(and(eq(writerTokens.id, tokenId), isNull(writerTokens.revokedAt))),
  );
  await db.batch([
    db.delete(writerTokenProjects).where(and(eq(writerTokenProjects.tokenId, tokenId), stillActive)),
    ...(projectIds.length > 0 ? [bindActiveToken(db, tokenId, projectIds)] : []),
  ]);
  return { outcome: "replaced" };
}

export type RevokeWriterTokenResult = { outcome: "revoked" } | { outcome: "not_found" } | { outcome: "already_revoked" };

/** Stops a token on its next request. Its bindings stay, like the CLI's revoke. */
export async function revokeWriterTokenById(db: Db, tokenId: string): Promise<RevokeWriterTokenResult> {
  const revoked = await db
    .update(writerTokens)
    .set({ revokedAt: Date.now() })
    .where(and(eq(writerTokens.id, tokenId), isNull(writerTokens.revokedAt)))
    .returning({ id: writerTokens.id });
  if (revoked.length === 1) return { outcome: "revoked" };

  // Not atomic with the update: it only explains a refusal that has already happened.
  const [found] = await db.select({ id: writerTokens.id }).from(writerTokens).where(eq(writerTokens.id, tokenId));
  return found ? { outcome: "already_revoked" } : { outcome: "not_found" };
}
