import { and, asc, eq, isNotNull, ne, notExists, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { SettingsProject } from "../../shared/schemas/project-repo";
import type { Db } from "./client";
import { backlogItems, lanes, projects, tasks } from "./schema";
import { inScope, type Scope } from "./scope";

export type CreateProjectResult = { outcome: "created"; id: string } | { outcome: "slug_taken" } | { outcome: "repo_taken" };

/** `repo` is lowercase `owner/name`. When the insert hits a unique column, one read tells which one. */
export async function createProject(db: Db, input: { name: string; slug: string; repo?: string }): Promise<CreateProjectResult> {
  const id = uuidv7();
  const inserted = await db
    .insert(projects)
    .values({ id, ...input, createdAt: Date.now() })
    .onConflictDoNothing()
    .returning({ id: projects.id });
  if (inserted.length === 1) return { outcome: "created", id };
  const [sameSlug] = await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, input.slug));
  return sameSlug ? { outcome: "slug_taken" } : { outcome: "repo_taken" };
}

export type SetProjectRepoResult = { outcome: "set"; project: SettingsProject } | { outcome: "not_found" } | { outcome: "repo_taken" };

/**
 * Links the project named by `slug` to `repo` (lowercase `owner/name`), or unlinks it with null.
 * Only where later GitHub deliveries go changes: lanes keep the repo they have.
 */
export async function setProjectRepo(db: Db, slug: string, repo: string | null): Promise<SetProjectRepoResult> {
  const [found] = await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, slug));
  if (!found) return { outcome: "not_found" };
  // One statement checks and writes, so a repo another project holds is refused instead of breaking the unique index.
  const free =
    repo === null
      ? undefined
      : notExists(
          db
            .select({ one: sql`1` })
            .from(projects)
            .where(and(eq(projects.repo, repo), ne(projects.id, found.id))),
        );
  const [project] = await db
    .update(projects)
    .set({ repo })
    .where(and(eq(projects.id, found.id), free))
    .returning({ id: projects.id, name: projects.name, slug: projects.slug, repo: projects.repo });
  // Projects are never deleted, so a project found above that wrote nothing lost to the repo's holder.
  return project ? { outcome: "set", project } : { outcome: "repo_taken" };
}

export function listProjects(db: Db, scope: Scope) {
  return db.select().from(projects).where(inScope(scope, projects.id)).orderBy(asc(projects.name), asc(projects.id));
}

const NO_SPEC_TEXT = {
  id: backlogItems.id,
  projectId: backlogItems.projectId,
  title: backlogItems.title,
  column: backlogItems.column,
  hasSpec: sql<boolean>`${backlogItems.spec} IS NOT NULL`.mapWith(Boolean),
  chatUrl: backlogItems.chatUrl,
  flagReason: backlogItems.flagReason,
  flagChatUrl: backlogItems.flagChatUrl,
  flagRaisedAt: backlogItems.flagRaisedAt,
  movedAt: backlogItems.movedAt,
  createdAt: backlogItems.createdAt,
};

/** A project with its backlog items (no spec text), its lanes, and the tasks that are open or flagged. Null when out of scope. */
export async function getProjectOverview(db: Db, scope: Scope, projectId: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), inScope(scope, projects.id)));
  if (!project) return null;

  const [items, projectLanes, openTasks] = await Promise.all([
    db.select(NO_SPEC_TEXT).from(backlogItems).where(eq(backlogItems.projectId, projectId)).orderBy(asc(backlogItems.createdAt), asc(backlogItems.id)),
    db.select().from(lanes).where(eq(lanes.projectId, projectId)).orderBy(asc(lanes.createdAt), asc(lanes.id)),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.projectId, projectId), or(isNotNull(tasks.flagRaisedAt), eq(tasks.status, "in_progress"), eq(tasks.status, "pr_open"))))
      .orderBy(asc(tasks.createdAt), asc(tasks.id)),
  ]);
  return { project, backlogItems: items, lanes: projectLanes, tasks: openTasks };
}
