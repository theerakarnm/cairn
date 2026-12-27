import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function namesInSchema(type: "table" | "index") {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = ?")
    .bind(type)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

describe("D1 migrations", () => {
  it("create exactly the Better Auth tables, the push subscriptions table and the board tables", async () => {
    const tables = await namesInSchema("table");
    const appTables = tables.filter((name) => !name.startsWith("sqlite_") && !name.startsWith("_cf_") && name !== "d1_migrations");
    expect(appTables.sort()).toEqual([
      "account",
      "backlog_items",
      "github_deliveries",
      "lane_run_log",
      "lanes",
      "projects",
      "push_subscriptions",
      "runner",
      "session",
      "task_checklist_items",
      "task_events",
      "tasks",
      "user",
      "verification",
      "writer_token_projects",
      "writer_tokens",
    ]);
  });

  it("create the push subscriptions index", async () => {
    const indexes = await namesInSchema("index");
    expect(indexes).toContain("push_subscriptions_user_idx");
  });

  it("create the indexes that scope the board by foreign key", async () => {
    const indexes = await namesInSchema("index");
    expect(indexes).toEqual(
      expect.arrayContaining([
        "backlog_items_project_idx",
        "lane_run_log_lane_ended_idx",
        "lane_run_log_started_idx",
        "lanes_backlog_item_idx",
        "lanes_project_idx",
        "lanes_project_slug_unique",
        "tasks_lane_idx",
        "tasks_project_idx",
        "task_events_task_at_idx",
        "task_checklist_items_task_position_idx",
        "writer_token_projects_project_idx",
        "writer_tokens_active_name_unique",
        "writer_tokens_token_hash_unique",
        "projects_slug_unique",
        "projects_repo_unique",
        "lanes_repo_branch_idx",
      ]),
    );
  });
});

describe("board table constraints", () => {
  const now = 1_700_000_000_000;
  const chat = "https://chat.example.com/1";

  /** One project with a backlog item and a lane; returns their ids. */
  async function seedLane() {
    const [project, item, lane] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await env.DB.batch([
      env.DB.prepare("INSERT INTO projects (id, name, slug, created_at) VALUES (?1, 'Example', ?1, ?2)").bind(project, now),
      env.DB.prepare(
        'INSERT INTO backlog_items (id, project_id, title, "column", chat_url, moved_at, created_at) VALUES (?1, ?2, \'Item\', \'queue\', ?3, ?4, ?4)',
      ).bind(item, project, chat, now),
      env.DB.prepare("INSERT INTO lanes (id, backlog_item_id, project_id, name, created_at) VALUES (?1, ?2, ?3, 'Lane', ?4)").bind(lane, item, project, now),
    ]);
    return { project, item, lane };
  }

  function insertTask({ lane, project }: { lane: string; project: string }, status: string, finishedAt: number | null) {
    return env.DB.prepare(
      "INSERT INTO tasks (id, lane_id, project_id, title, status, finished_at, chat_url, moved_at, created_at) VALUES (?1, ?2, ?3, 'Task', ?4, ?5, ?6, ?7, ?7)",
    ).bind(crypto.randomUUID(), lane, project, status, finishedAt, chat, now);
  }

  it("refuse a status outside the allowed values and a finished_at that does not match the status", async () => {
    const seeded = await seedLane();

    await expect(insertTask(seeded, "archived", null).run()).rejects.toThrow();
    await expect(insertTask(seeded, "done", null).run()).rejects.toThrow();
    await expect(insertTask(seeded, "in_progress", now).run()).rejects.toThrow();
    await expect(insertTask(seeded, "cancelled", now).run()).resolves.toBeDefined();
  });

  it("accepts a lane inserted with only the original columns, leaving the worktree fields null", async () => {
    const { lane } = await seedLane();

    const row = await env.DB.prepare("SELECT slug, repo, state, attempts, worktree_deleted_at FROM lanes WHERE id = ?1")
      .bind(lane)
      .first<{ slug: string | null; repo: string | null; state: string | null; attempts: number | null; worktree_deleted_at: number | null }>();

    expect(row).toEqual({ slug: null, repo: null, state: null, attempts: null, worktree_deleted_at: null });
  });

  it("accepts a task inserted with only the original columns, leaving its description null and its checklist rev 0", async () => {
    const seeded = await seedLane();
    await insertTask(seeded, "in_progress", null).run();

    const rows = await env.DB.prepare("SELECT description, checklist_rev FROM tasks WHERE lane_id = ?1")
      .bind(seeded.lane)
      .all<{ description: string | null; checklist_rev: number }>();

    expect(rows.results).toEqual([{ description: null, checklist_rev: 0 }]);
  });

  it("refuse a checklist item ticked without its role or a role without its tick, and an item without its task", async () => {
    const seeded = await seedLane();
    await insertTask(seeded, "in_progress", null).run();
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE lane_id = ?1").bind(seeded.lane).first<{ id: string }>();
    const insertItem = (taskId: string, doneAt: number | null, doneByRole: string | null) =>
      env.DB.prepare("INSERT INTO task_checklist_items (id, task_id, position, text, done_at, done_by_role) VALUES (?1, ?2, 0, 'Item', ?3, ?4)").bind(
        crypto.randomUUID(),
        taskId,
        doneAt,
        doneByRole,
      );

    await expect(insertItem(task?.id ?? "", now, null).run()).rejects.toThrow();
    await expect(insertItem(task?.id ?? "", null, "engineer").run()).rejects.toThrow();
    await expect(insertItem("missing", null, null).run()).rejects.toThrow();
    await expect(insertItem(task?.id ?? "", now, "engineer").run()).resolves.toBeDefined();
  });

  it("accepts any event kind and actor role, so new kinds need no table rebuild, but no event without its task", async () => {
    const seeded = await seedLane();
    await insertTask(seeded, "in_progress", null).run();
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE lane_id = ?1").bind(seeded.lane).first<{ id: string }>();
    const insertEvent = (taskId: string) =>
      env.DB.prepare("INSERT INTO task_events (id, task_id, kind, at, actor_role, note) VALUES (?1, ?2, 'a_later_kind', ?3, 'a_later_role', NULL)").bind(
        crypto.randomUUID(),
        taskId,
        now,
      );

    await expect(insertEvent(task?.id ?? "").run()).resolves.toBeDefined();
    await expect(insertEvent("missing").run()).rejects.toThrow();
  });

  it("let many projects have no repo but no two projects share one", async () => {
    const insertProject = (repo: string | null) =>
      env.DB.prepare("INSERT INTO projects (id, name, slug, created_at, repo) VALUES (?1, 'Example', ?1, ?2, ?3)").bind(crypto.randomUUID(), now, repo);
    const repo = `example-owner/${crypto.randomUUID()}`;

    await expect(insertProject(null).run()).resolves.toBeDefined();
    await expect(insertProject(null).run()).resolves.toBeDefined();
    await expect(insertProject(repo).run()).resolves.toBeDefined();
    await expect(insertProject(repo).run()).rejects.toThrow();
  });

  it("refuse a GitHub delivery id that was already stored, and a delivery stored without its outcome", async () => {
    const insertDelivery = (id: string) =>
      env.DB.prepare("INSERT INTO github_deliveries (id, received_at, outcome, reason) VALUES (?1, ?2, 'ignored', 'task_done')").bind(id, now);
    const id = crypto.randomUUID();

    await expect(insertDelivery(id).run()).resolves.toBeDefined();
    await expect(insertDelivery(id).run()).rejects.toThrow();
    await expect(env.DB.prepare("INSERT INTO github_deliveries (id, received_at) VALUES (?1, ?2)").bind(crypto.randomUUID(), now).run()).rejects.toThrow();
  });

  it("refuse a flag with only some of its fields", async () => {
    const { item } = await seedLane();

    await expect(env.DB.prepare("UPDATE backlog_items SET flag_reason = 'Look' WHERE id = ?").bind(item).run()).rejects.toThrow();
  });
});
