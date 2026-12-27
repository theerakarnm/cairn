import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "../db/client";
import { user } from "../db/schema";
import { type FakeInternet, fakeInternet } from "../test/fake-internet";
import { connectMcp, issueToken } from "../test/mcp";
import { testEnv } from "../test/test-browser";
import { createTestUser } from "../test/users";

type Bot = Awaited<ReturnType<typeof connectMcp>>;

const CHAT = "https://chat.example.com/room/1";

let internet: FakeInternet;
let warn: ReturnType<typeof vi.spyOn>;
let counter = 0;
const unique = (prefix: string) => `${prefix}-${counter++}`;

beforeEach(() => {
  internet = fakeInternet();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await env.DB.batch([env.DB.prepare("DELETE FROM push_subscriptions"), env.DB.prepare("DELETE FROM user")]);
});

async function bot(role: "front_desk" | "ba" | "coordinator", bindings: Env = testEnv, projectSlugs: string[] = []): Promise<Bot> {
  return connectMcp(await issueToken(unique(`example-${role}`), role, projectSlugs), bindings);
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  return String((await outcome).data.id);
}

/** An item and a task, each ready to be flagged. */
async function cards(bindings: Env = testEnv) {
  const frontDesk = await bot("front_desk", bindings);
  const slug = unique("example-push");
  const project = await idOf(frontDesk.call("create_project", { name: "Example", slug }));
  const item = await idOf(frontDesk.call("create_backlog_item", { project_id: project, title: "Item title", chat_url: CHAT }));
  const coordinator = await bot("coordinator", bindings, [slug]);
  const lane = await idOf(coordinator.call("create_lane", { backlog_item_id: item, name: "Lane", slug: "lane", repo: "example" }));
  const task = await idOf(coordinator.call("create_task", { lane_id: lane, title: "Task title", chat_url: CHAT }));
  return { frontDesk, coordinator, ba: await bot("ba", bindings), item, task };
}

const raise = (kind: "task" | "backlog_item", id: string, reason = "Need a decision") => ({ target: { kind, id }, reason, chat_url: CHAT });

/** The owner account, with the email in another case than OWNER_EMAIL. Made once per test. */
async function ownerId() {
  const existing = await env.DB.prepare("SELECT id FROM user").first<{ id: string }>();
  if (existing) return existing.id;
  const id = `test-user-${crypto.randomUUID()}`;
  await createDb(env.DB).insert(user).values({ id, name: "ผู้ทดสอบ", email: "Owner@Example.com", emailVerified: true });
  return id;
}

async function deviceFor(userId: string) {
  const subscription = await internet.push.subscribe();
  await env.DB.prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, Date.now())
    .run();
  return subscription.endpoint;
}

const rowExists = async (endpoint: string) => (await env.DB.prepare("SELECT 1 AS n FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).first()) !== null;
const ownerDevice = async () => deviceFor(await ownerId());

describe("pushing a raised flag", () => {
  it("sends the owner one notification with the card and the reason", async () => {
    const endpoint = await ownerDevice();
    const { coordinator, task } = await cards();

    const result = await coordinator.call("raise_flag", raise("task", task, "Which logo do you want?"));

    expect(result.data).toEqual({ outcome: "raised" });
    expect(internet.push.payloadsTo(endpoint)).toEqual([{ title: "รอคุณ: Task title", body: "Which logo do you want?", url: "/" }]);
  });

  it("pushes for a backlog item too", async () => {
    const endpoint = await ownerDevice();
    const { frontDesk, item } = await cards();

    await frontDesk.call("raise_flag", raise("backlog_item", item));

    expect(internet.push.payloadsTo(endpoint)).toMatchObject([{ title: "รอคุณ: Item title" }]);
  });

  it("pushes when a ba or a coordinator raises", async () => {
    const endpoint = await ownerDevice();
    const { ba, coordinator, item, task } = await cards();

    await ba.call("raise_flag", raise("backlog_item", item));
    await coordinator.call("raise_flag", raise("task", task));

    expect(internet.push.payloadsTo(endpoint)).toHaveLength(2);
  });

  it("sends once for a flag that is already up, and again after it was cleared", async () => {
    const endpoint = await ownerDevice();
    const { frontDesk, coordinator, ba, task } = await cards();

    await coordinator.call("raise_flag", raise("task", task));
    await ba.call("raise_flag", raise("task", task));
    expect(internet.push.payloadsTo(endpoint)).toHaveLength(1);

    await frontDesk.call("clear_flag", { target: { kind: "task", id: task } });
    expect(internet.push.payloadsTo(endpoint)).toHaveLength(1);
    await coordinator.call("raise_flag", raise("task", task));
    expect(internet.push.payloadsTo(endpoint)).toHaveLength(2);
  });

  it("sends nothing for a card that does not exist", async () => {
    const endpoint = await ownerDevice();
    const { frontDesk } = await cards();

    await frontDesk.call("raise_flag", raise("task", "missing"));

    expect(internet.push.payloadsTo(endpoint)).toEqual([]);
  });

  it("sends nothing to a user who is not the owner", async () => {
    await ownerId();
    const stranger = await deviceFor(await createTestUser());
    const { coordinator, task } = await cards();

    await coordinator.call("raise_flag", raise("task", task));

    expect(internet.push.payloadsTo(stranger)).toEqual([]);
  });

  it("cuts the reason at 200 code points, not UTF-16 units", async () => {
    const endpoint = await ownerDevice();
    const { coordinator, task } = await cards();

    await coordinator.call("raise_flag", raise("task", task, "😀".repeat(300)));

    expect(internet.push.payloadsTo(endpoint)).toMatchObject([{ body: "😀".repeat(200) }]);
  });
});

describe("a push that fails", () => {
  it.each([404, 410])("drops a device the push service reports as gone (%i)", async (status) => {
    const gone = await ownerDevice();
    const other = await ownerDevice();
    internet.push.answer(gone, status);
    const { coordinator, task } = await cards();

    const result = await coordinator.call("raise_flag", raise("task", task));

    expect(result.data).toEqual({ outcome: "raised" });
    expect(await rowExists(gone)).toBe(false);
    expect(await rowExists(other)).toBe(true);
    expect(internet.push.payloadsTo(other)).toHaveLength(1);
  });

  it.each([500, 403])("keeps the device and logs the status (%i)", async (status) => {
    const endpoint = await ownerDevice();
    const other = await ownerDevice();
    internet.push.answer(endpoint, status);
    const { coordinator, task } = await cards();

    const result = await coordinator.call("raise_flag", raise("task", task, "Secret reason"));

    expect(result.data).toEqual({ outcome: "raised" });
    expect(await rowExists(endpoint)).toBe(true);
    expect(internet.push.payloadsTo(other)).toHaveLength(1);
    const logged = warn.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0] ?? "")).toMatchObject({ code: "PUSH_FAILED", status });
    expect(logged[0]).not.toContain(endpoint);
    expect(logged[0]).not.toContain("Secret reason");
  });

  it("keeps the device when the network fails, and still raises the flag", async () => {
    const endpoint = await ownerDevice();
    const other = await ownerDevice();
    internet.on(endpoint, () => {
      throw new Error("network down");
    });
    const { coordinator, task } = await cards();

    const result = await coordinator.call("raise_flag", raise("task", task));

    expect(result.data).toEqual({ outcome: "raised" });
    expect(await rowExists(endpoint)).toBe(true);
    expect(internet.push.payloadsTo(other)).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("logs once and still raises the flag when the VAPID settings are missing", async () => {
    const endpoint = await ownerDevice();
    const bindings = { ...testEnv, VAPID_PRIVATE_KEY: "" };
    const { coordinator, task } = await cards(bindings);

    const result = await coordinator.call("raise_flag", raise("task", task));

    expect(result.data).toEqual({ outcome: "raised" });
    expect(internet.push.payloadsTo(endpoint)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
