import { and, asc, desc, eq, inArray, lt, or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { v7 as uuidv7 } from "uuid";
import type { BranchEvent } from "../github/delivery";
import { type BranchState, decideGithubWrites, type EndedTaskReason, type GithubWrite } from "../github/github-moves";
import { sha256Hex } from "../sha256";
import type { Db } from "./client";
import { endRun, releaseLock } from "./lane-runs";
import { backlogItems, githubDeliveries, lanes, projects, tasks } from "./schema";
import { insertEvent } from "./tasks";
import { isEnding } from "./task-moves";

/** How long a delivery id is kept. GitHub redelivers only recent deliveries, so older ids can go. */
const KEEP_DELIVERIES_MS = 30 * 24 * 60 * 60 * 1000;

/** Why a stored delivery wrote nothing to the board. */
export type DeliveryIgnoredReason = EndedTaskReason | "slug_conflict";

export type ApplyDeliveryResult =
  | { outcome: "applied" }
  | { outcome: "ignored"; reason: DeliveryIgnoredReason }
  | { outcome: "duplicate" }
  | { outcome: "no_project" };

type Statement = BatchItem<"sqlite">;

/** Where the branch's lane and task live. The SQL parts find them inside the batch, so they also see rows the batch just made. */
type Target = { projectId: string; event: BranchEvent; now: number; lane: SQL; task: SQL };

/** A lane a coordinator made stores the repo folder name; one GitHub made stores `owner/name`. Both match, oldest first. */
function laneLookup(projectId: string, event: BranchEvent) {
  return and(
    eq(lanes.projectId, projectId),
    eq(lanes.branch, event.branch),
    or(eq(lanes.repo, event.repo.fullName), eq(lanes.repo, event.repo.name)),
  );
}

function targetOf(projectId: string, event: BranchEvent, now: number): Target {
  const lane = sql`(SELECT ${lanes.id} FROM ${lanes} WHERE ${laneLookup(projectId, event)} ORDER BY ${lanes.createdAt}, ${lanes.id} LIMIT 1)`;
  const task = sql`(SELECT ${tasks.id} FROM ${tasks} WHERE ${tasks.laneId} = ${lane} ORDER BY ${tasks.createdAt} DESC, ${tasks.id} DESC LIMIT 1)`;
  return { projectId, event, now, lane, task };
}

async function readBranchState(db: Db, projectId: string, event: BranchEvent): Promise<BranchState> {
  const [lane] = await db
    .select({ id: lanes.id, state: lanes.state, prUrl: lanes.prUrl, lastWipSha: lanes.lastWipSha })
    .from(lanes)
    .where(laneLookup(projectId, event))
    .orderBy(asc(lanes.createdAt), asc(lanes.id))
    .limit(1);
  if (!lane) return { lane: null, task: null };
  const [task] = await db
    .select({ status: tasks.status, prUrl: tasks.prUrl })
    .from(tasks)
    .where(eq(tasks.laneId, lane.id))
    .orderBy(desc(tasks.createdAt), desc(tasks.id))
    .limit(1);
  return { lane: { state: lane.state, prUrl: lane.prUrl, lastWipSha: lane.lastWipSha }, task: task ?? null };
}

/** The first `Cairn-Item` id that names a backlog item of this project. Ids of other projects are passed over, never an error. */
async function namedItemId(db: Db, projectId: string, itemIds: readonly string[]) {
  if (itemIds.length === 0) return null;
  const found = await db
    .select({ id: backlogItems.id })
    .from(backlogItems)
    .where(and(eq(backlogItems.projectId, projectId), inArray(backlogItems.id, [...itemIds])));
  const ids = new Set(found.map((row) => row.id));
  return itemIds.find((id) => ids.has(id)) ?? null;
}

/** The `GitHub: <feature>` item, made in the queue when the project has none, then found by title so a racing delivery shares it. */
function featureItem(db: Db, target: Target): { statements: Statement[]; itemId: SQL } {
  const title = `GitHub: ${target.event.feature}`;
  const sameTitle = and(eq(backlogItems.projectId, target.projectId), eq(backlogItems.title, title));
  const insert = db.insert(backlogItems).select(
    db
      .select({
        id: sql`${uuidv7()}`.as("id"),
        projectId: projects.id,
        title: sql`${title}`.as("title"),
        spec: sql`NULL`.as("spec"),
        column: sql`'queue'`.as("column"),
        chatUrl: sql`${target.event.repo.url}`.as("chat_url"),
        flagReason: sql`NULL`.as("flag_reason"),
        flagChatUrl: sql`NULL`.as("flag_chat_url"),
        flagRaisedAt: sql`NULL`.as("flag_raised_at"),
        movedAt: sql`${target.now}`.as("moved_at"),
        createdAt: sql`${target.now}`.as("created_at"),
      })
      .from(projects)
      .where(and(eq(projects.id, target.projectId), sql`NOT EXISTS (SELECT 1 FROM ${backlogItems} WHERE ${sameTitle})`)),
  );
  const itemId = sql`(SELECT ${backlogItems.id} FROM ${backlogItems} WHERE ${sameTitle} ORDER BY ${backlogItems.createdAt}, ${backlogItems.id} LIMIT 1)`;
  return { statements: [insert], itemId };
}

/**
 * The branch with `/` turned into `-`, unless another lane of the project holds that slug: then the slug ends with the
 * start of the branch's hash, so `feature/a/b` and `feature/a-b` each get a lane. Same branch, same slug, so a racing
 * delivery of the branch clashes on the slug instead of adding a second lane.
 */
async function laneSlug(db: Db, projectId: string, branch: string) {
  const slug = branch.replaceAll("/", "-");
  const [holder] = await db
    .select({ id: lanes.id })
    .from(lanes)
    .where(and(eq(lanes.projectId, projectId), eq(lanes.slug, slug)));
  return holder === undefined ? slug : `${slug}-${(await sha256Hex(branch)).slice(0, 6)}`;
}

/**
 * A lane for the branch, with no worktree path: GitHub does not know where the worktree is.
 * Made only while no lane is found for the branch, so a racing delivery that made it first wins,
 * and every later statement finds that lane by branch.
 */
async function createLane(db: Db, target: Target): Promise<Statement[]> {
  const { event, now } = target;
  const namedId = await namedItemId(db, target.projectId, event.itemIds);
  const item = namedId === null ? featureItem(db, target) : { statements: [], itemId: sql`${namedId}` };
  const slug = await laneSlug(db, target.projectId, event.branch);
  const lane = db
    .insert(lanes)
    .select(
      db
        .select({
          id: sql`${uuidv7()}`.as("id"),
          backlogItemId: sql`${item.itemId}`.as("backlog_item_id"),
          projectId: projects.id,
          name: sql`${event.branch}`.as("name"),
          createdAt: sql`${now}`.as("created_at"),
          slug: sql`${slug}`.as("slug"),
          repo: sql`${event.repo.fullName}`.as("repo"),
          branch: sql`${event.branch}`.as("branch"),
          worktreePath: sql`NULL`.as("worktree_path"),
          state: sql`'new'`.as("state"),
          stateAt: sql`${now}`.as("state_at"),
          lastWipSha: sql`NULL`.as("last_wip_sha"),
          lastWipAt: sql`NULL`.as("last_wip_at"),
          dirtyFiles: sql`NULL`.as("dirty_files"),
          unpushedCommits: sql`NULL`.as("unpushed_commits"),
          notes: sql`NULL`.as("notes"),
          model: sql`NULL`.as("model"),
          effort: sql`NULL`.as("effort"),
          attempts: sql`NULL`.as("attempts"),
          prUrl: sql`NULL`.as("pr_url"),
          worktreeDeletedAt: sql`NULL`.as("worktree_deleted_at"),
        })
        .from(projects)
        .where(and(eq(projects.id, target.projectId), sql`NOT EXISTS (SELECT 1 FROM ${lanes} WHERE ${laneLookup(target.projectId, event)})`)),
    )
    .onConflictDoNothing();
  return [...item.statements, lane];
}

function createTask(db: Db, target: Target, write: Extract<GithubWrite, { kind: "create_task" }>): Statement[] {
  const id = uuidv7();
  const insert = db.insert(tasks).select(
    db
      .select({
        id: sql`${id}`.as("id"),
        laneId: lanes.id,
        projectId: lanes.projectId,
        title: sql`${write.title}`.as("title"),
        description: sql`NULL`.as("description"),
        status: sql`'in_progress'`.as("status"),
        prUrl: sql`NULL`.as("pr_url"),
        finishedAt: sql`NULL`.as("finished_at"),
        chatUrl: sql`${write.chatUrl}`.as("chat_url"),
        flagReason: sql`NULL`.as("flag_reason"),
        flagChatUrl: sql`NULL`.as("flag_chat_url"),
        flagRaisedAt: sql`NULL`.as("flag_raised_at"),
        movedAt: sql`${target.now}`.as("moved_at"),
        createdAt: sql`${target.now}`.as("created_at"),
        checklistRev: sql`0`.as("checklist_rev"),
      })
      .from(lanes)
      .where(and(sql`${lanes.id} = ${target.lane}`, sql`NOT EXISTS (SELECT 1 FROM ${tasks} WHERE ${tasks.laneId} = ${lanes.id})`)),
  );
  return [insert, insertEvent(db, eq(tasks.id, id), { kind: "created", at: target.now, role: "github" })];
}

function laneState(db: Db, target: Target, write: Extract<GithubWrite, { kind: "lane_state" }>): Statement[] {
  const update = db
    .update(lanes)
    .set({ state: write.to, stateAt: target.now })
    .where(and(sql`${lanes.id} = ${target.lane}`, inArray(sql`COALESCE(${lanes.state}, 'new')`, [...write.from])));
  // A closed lane runs nothing, the same as close_lane: its lock is freed and its open run ends.
  return write.to === "running" ? [update] : [update, releaseLock(db, target.lane), endRun(db, target.lane, target.now, write.to)];
}

function wip(db: Db, target: Target, write: Extract<GithubWrite, { kind: "wip" }>): Statement[] {
  const newHead = and(sql`${lanes.id} = ${target.lane}`, sql`${lanes.lastWipSha} IS NOT ${write.sha}`);
  const update = db.update(lanes).set({ lastWipSha: write.sha, lastWipAt: target.now }).where(newHead);
  if (write.event === null) return [update];
  // Before the update, so a push and a synchronize of the same head write one event between them.
  const announced = and(
    sql`${tasks.id} = ${target.task}`,
    eq(tasks.status, "pr_open"),
    sql`EXISTS (SELECT 1 FROM ${lanes} WHERE ${newHead})`,
  );
  return [insertEvent(db, announced, { kind: write.event, at: target.now, role: "github" }), update];
}

function taskMove(db: Db, target: Target, write: Extract<GithubWrite, { kind: "task_move" }>): Statement[] {
  const movable = and(sql`${tasks.id} = ${target.task}`, inArray(tasks.status, [...write.from]));
  const note = write.note === null ? undefined : sql`${write.note}`;
  return [
    insertEvent(db, movable, { kind: write.event, at: target.now, role: "github", ...(note && { note }) }),
    db
      .update(tasks)
      .set({
        status: write.to,
        movedAt: target.now,
        // In the same UPDATE as the status, or tasks_finished_check refuses the row.
        finishedAt: isEnding(write.to) ? target.now : null,
        ...(write.prUrl !== null && { prUrl: write.prUrl }),
      })
      .where(movable),
  ];
}

function statementsFor(db: Db, target: Target, write: Exclude<GithubWrite, { kind: "create_lane" }>): Statement[] {
  switch (write.kind) {
    case "create_task":
      return createTask(db, target, write);
    case "lane_state":
      return laneState(db, target, write);
    case "lane_pr_url":
      return [
        db
          .update(lanes)
          .set({ prUrl: write.prUrl })
          .where(and(sql`${lanes.id} = ${target.lane}`, sql`${lanes.prUrl} IS NOT ${write.prUrl}`)),
      ];
    case "wip":
      return wip(db, target, write);
    case "task_move":
      return taskMove(db, target, write);
    case "task_pr_url": {
      const retargetable = and(sql`${tasks.id} = ${target.task}`, eq(tasks.status, "pr_open"), sql`${tasks.prUrl} IS NOT ${write.prUrl}`);
      return [
        insertEvent(db, retargetable, { kind: "pr_updated", at: target.now, role: "github" }),
        db.update(tasks).set({ prUrl: write.prUrl }).where(retargetable),
      ];
    }
    case "adopt_pr":
      return [
        db
          .update(tasks)
          .set({
            title: sql`CASE WHEN ${inArray(tasks.title, [...write.replacesTitles])} THEN ${write.title} ELSE ${tasks.title} END`,
            chatUrl: sql`CASE WHEN ${tasks.chatUrl} = ${write.replacesChatUrl} THEN ${write.chatUrl} ELSE ${tasks.chatUrl} END`,
          })
          .where(sql`${tasks.id} = ${target.task}`),
      ];
    default: {
      const unreachable: never = write;
      throw new Error(`Unhandled GitHub write: ${String(unreachable)}`);
    }
  }
}

async function wasStored(db: Db, deliveryId: string) {
  const [row] = await db.select({ id: githubDeliveries.id }).from(githubDeliveries).where(eq(githubDeliveries.id, deliveryId));
  return row !== undefined;
}

async function hasLane(db: Db, projectId: string, event: BranchEvent) {
  const [lane] = await db.select({ id: lanes.id }).from(lanes).where(laneLookup(projectId, event)).limit(1);
  return lane !== undefined;
}

type ApplyInput = { deliveryId: string; event: BranchEvent; now: number };

/**
 * Moves the board for one branch event. The delivery id is the batch's first insert and D1 runs a batch as one
 * transaction, so a redelivery, even a concurrent one, fails on the primary key and writes nothing.
 * An ignored delivery is stored too, with its reason, so its redelivery is a duplicate as well.
 */
export async function applyGithubDelivery(db: Db, { deliveryId, event, now }: ApplyInput): Promise<ApplyDeliveryResult> {
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.repo, event.repo.fullName));
  if (!project) return { outcome: "no_project" };

  const { writes, ignored } = decideGithubWrites(event, await readBranchState(db, project.id, event));
  const target = targetOf(project.id, event, now);
  const statements: Statement[] = [];
  for (const write of writes) {
    statements.push(...(write.kind === "create_lane" ? await createLane(db, target) : statementsFor(db, target, write)));
  }

  try {
    await db.batch([
      db.insert(githubDeliveries).values({ id: deliveryId, receivedAt: now, outcome: ignored === null ? "applied" : "ignored", reason: ignored }),
      db.delete(githubDeliveries).where(lt(githubDeliveries.receivedAt, now - KEEP_DELIVERIES_MS)),
      ...statements,
    ]);
  } catch (error) {
    // The batch rolled back, so the id is there only if another transaction stored it: that is the duplicate. D1 gives no typed error to check instead.
    if (await wasStored(db, deliveryId)) return { outcome: "duplicate" };
    throw error;
  }
  if (ignored !== null) return { outcome: "ignored", reason: ignored };
  // Every write needs the lane, so with none for the branch the batch changed nothing on it.
  if (writes.some((write) => write.kind === "create_lane") && !(await hasLane(db, project.id, event))) {
    await db.update(githubDeliveries).set({ outcome: "ignored", reason: "slug_conflict" }).where(eq(githubDeliveries.id, deliveryId));
    return { outcome: "ignored", reason: "slug_conflict" };
  }
  return { outcome: "applied" };
}
