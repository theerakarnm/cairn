import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, signedOut } from "../test/fake-api";
import { answerLanes, deletableLane, pausedLane, runEntry, staleLane } from "../test/system";
import { openPage } from "../test/render-app";

// 2023-11-14T22:13:20Z, which is 15 Nov 2023 05:13 in Bangkok.
const AT = 1_700_000_000_000;
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((result, [name, value]) => result.replace(`{{${name}}}`, String(value)), text);
const table = (name: string) => screen.findByRole("table", { name });
const bodyRows = (list: HTMLElement) => within(list).getAllByRole("row").slice(1) as HTMLTableRowElement[];

describe("system page states", () => {
  it("shows the title, the overview tab and a loading line while it loads", async () => {
    answer("GET /api/lanes", () => new Promise(() => {}));
    await openPage("/lanes");

    expect(screen.getByRole("heading", { level: 1, name: th.system.title })).toBeTruthy();
    expect(screen.getByRole("link", { name: th.projectShell.overview }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("status").textContent).toBe(th.projectShell.loading);
  });

  it("shows the error and retries on the button", async () => {
    answer("GET /api/lanes", apiError(429, "RATE_LIMITED"));
    await openPage("/lanes");
    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(alert.textContent).toContain(th.errors.api.RATE_LIMITED);

    answerLanes({});
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByText(th.system.lock.free)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes to Login when the lanes answer 401", async () => {
    answer("GET /api/lanes", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/lanes");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });

  it("sends a signed-out visit to Login and shows no lanes", async () => {
    signedOut();
    answerLanes({ paused: [pausedLane("p1", { laneName: "Secret lane" })] });
    const router = await openPage("/lanes");

    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByText("Secret lane")).toBeNull();
  });
});

describe("system page lock panel", () => {
  it("is quiet when no lane runs", async () => {
    answerLanes({});
    await openPage("/lanes");

    const panel = within(await screen.findByRole("region", { name: th.system.lock.label }));
    expect(panel.getByText(th.system.lock.free)).toBeTruthy();
    expect(panel.getByText(th.system.lock.pausedLanes)).toBeTruthy();
  });

  it("shows the limit reset time when blocked", async () => {
    answerLanes({ banner: { kind: "blocked", resumeAfter: AT } });
    await openPage("/lanes");

    const panel = within(await screen.findByRole("region", { name: th.system.lock.label }));
    expect(panel.getByText(fill(th.system.lock.blocked, { time: "05:13" }))).toBeTruthy();
    expect(panel.getByText("05:13").nextElementSibling?.textContent).toBe(th.system.lock.limitReset);
  });

  it("names the lane, project, repo, start and model, and counts the paused lanes", async () => {
    const leaseExpiresAt = Date.now() + 42 * 60_000 - 1000;
    answerLanes({
      banner: { kind: "running", laneName: "lane-a", projectName: "Alpha", repo: "example/alpha", worktreePath: "/work/a", leaseExpiresAt, model: "opus", startedAt: AT },
      paused: [pausedLane("p1"), pausedLane("p2")],
    });
    await openPage("/lanes");

    const panel = within(await screen.findByRole("region", { name: th.system.lock.label }));
    expect(panel.getByText(fill(th.system.lock.running, { lane: "lane-a" }))).toBeTruthy();
    expect(panel.getByText(fill(th.system.lock.meta, { project: "Alpha", repo: "example/alpha", start: "05:13", model: "opus" }))).toBeTruthy();
    expect(panel.getByText(th.system.lock.untilExpiry).previousElementSibling?.textContent).toBe(`42 ${th.system.lock.minutes}`);
    expect(panel.getByText(th.system.lock.pausedLanes).previousElementSibling?.textContent).toBe("2");
  });

  it("links to the waiting section of the overview", async () => {
    answerLanes({});
    await openPage("/lanes");

    expect((await screen.findByRole("link", { name: th.system.waitingLink })).getAttribute("href")).toBe("/#overview-waiting");
  });
});

describe("system page tables", () => {
  it("shows paused lanes with their resume time", async () => {
    answerLanes({ paused: [pausedLane("p1", { projectName: "Alpha", resumeAfter: AT }), pausedLane("p2")] });
    await openPage("/lanes");

    const [first, second] = bodyRows(await table(th.system.paused.title));
    expect(first?.textContent).toContain("lane-p1");
    expect(first?.textContent).toContain("Alpha");
    expect(first?.textContent).toContain(fill(th.system.paused.resumeAt, { time: "05:13" }));
    expect(second?.textContent).toContain(th.system.paused.resumeUnknown);
  });

  it("shows stale lanes with reason, checkpoint age and unpushed count", async () => {
    answerLanes({
      stale: [staleLane("s1", { reason: "unpushed_old", lastCheckpointAt: Date.now() - 2 * 86_400_000, unpushedCommits: 3 }), staleLane("s2", { reason: "run_expired" })],
    });
    await openPage("/lanes");

    const [first, second] = bodyRows(await table(th.system.stale.title));
    expect(first?.textContent).toContain(th.system.stale.reason.unpushed_old);
    expect(first?.textContent).toContain(fill(th.projectShell.ago.days, { n: 2 }));
    expect(first?.textContent).toContain(fill(th.system.stale.unpushed, { count: 3 }));
    expect(second?.textContent).toContain(th.system.stale.reason.run_expired);
    expect(second?.textContent).toContain(th.system.stale.noCheckpoint);
    expect(second?.textContent).not.toContain(fill(th.system.stale.unpushed, { count: "" }).trim());
  });

  it("shows deletable worktrees as plain path text with the outcome", async () => {
    answerLanes({ deletable: [deletableLane("d1", { outcome: "dropped", worktreePath: "/work/example/d1", closedAt: Date.now() - 3 * 3_600_000 })] });
    await openPage("/lanes");

    const [row] = bodyRows(await table(th.system.deletable.title));
    expect(row?.textContent).toContain("/work/example/d1");
    expect(row?.textContent).toContain(th.system.deletable.outcome.dropped);
    expect(row?.textContent).toContain(fill(th.projectShell.ago.hours, { n: 3 }));
  });

  it("shows today's runs with a duration only for ended runs, and the result badge for each status", async () => {
    answerLanes({
      runLog: [
        runEntry("r1", { status: "running", endedAt: null, reason: null }),
        runEntry("r2", { status: "stale", endedAt: null, reason: null }),
        runEntry("r3", { reason: "ended" }),
        runEntry("r4", { reason: "paused_usage_limit", endedAt: AT + 30_000 }),
        runEntry("r5", { reason: "merged" }),
        runEntry("r6", { reason: "dropped" }),
        runEntry("r7", { reason: "superseded" }),
      ],
    });
    await openPage("/lanes");

    const rows = bodyRows(await table(th.system.runs.title));
    const results = Object.values(th.system.runs.result);
    expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual([results[0], results[1], results[2], results[3], results[4], results[5], results[6]]);
    expect(rows[0]?.textContent).toContain("05:13");
    expect(rows[0]?.textContent).not.toContain("05:13 -");
    expect(rows[0]?.cells[3]?.textContent).toBe("-");
    expect(rows[1]?.cells[3]?.textContent).toBe("-");
    expect(rows[2]?.cells[0]?.textContent).toBe("05:13 - 06:18");
    expect(rows[2]?.cells[3]?.textContent).toBe("1h 05m");
    expect(rows[3]?.cells[3]?.textContent).toBe("<1m");
  });

  it("labels every cell so the phone layout can stack it", async () => {
    answerLanes({ runLog: [runEntry("r1")] });
    await openPage("/lanes");

    const [row] = bodyRows(await table(th.system.runs.title));
    const labels = [...(row?.querySelectorAll("[data-label]") ?? [])].map((cell) => cell.getAttribute("data-label"));
    expect(labels).toEqual([th.system.runs.time, th.system.cols.lane, th.system.cols.project, th.system.runs.duration, th.system.runs.resultCol]);
  });

  it("says so for each empty table", async () => {
    answerLanes({});
    await openPage("/lanes");

    expect(await screen.findByText(th.system.paused.empty)).toBeTruthy();
    expect(screen.getByText(th.system.stale.empty)).toBeTruthy();
    expect(screen.getByText(th.system.deletable.empty)).toBeTruthy();
    expect(screen.getByText(th.system.runs.empty)).toBeTruthy();
  });
});
