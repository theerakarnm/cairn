import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, requestsTo, signedOut } from "../test/fake-api";
import { answerLane, lanePage, laneTask } from "../test/project";
import { openPage } from "../test/render-app";

// 2023-11-14T22:13:20Z, which is 15 Nov 2023 05:13 in Bangkok.
const AT = 1_700_000_000_000;
const AT_TEXT = "15 พ.ย. 2566 05:13";

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((result, [name, value]) => result.replace(`{{${name}}}`, String(value)), text);

const panel = (name: string) => within(screen.getByRole("region", { name }));

/** The value next to a label in a panel's list. */
const valueNextTo = (panelName: string, label: string) => panel(panelName).getByText(label).nextElementSibling?.textContent;

describe("lane page states", () => {
  it("shows the lane key, the trail to its project and a loading line while it loads", async () => {
    answer("GET /api/projects/:project/lanes/:lane", () => new Promise(() => {}));
    await openPage("/p/khon/l/h-2");

    expect(screen.getByRole("heading", { level: 1, name: "h-2" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(th.projectShell.loading);
    const trail = within(screen.getByRole("navigation", { name: th.projectShell.breadcrumb }));
    expect(trail.getByRole("link", { name: "khon" }).getAttribute("href")).toBe("/p/khon");
  });

  it("asks for the lane with each part of the address encoded", async () => {
    answer("GET /api/projects/:project/lanes/:lane", () => new Promise(() => {}));
    await openPage("/p/khon/l/old%20lane");

    expect(requestsTo("GET /api/projects/khon/lanes/old%20lane")).toHaveLength(1);
  });

  it("says the lane is not found when the API answers 404", async () => {
    answer("GET /api/projects/:project/lanes/:lane", apiError(404, "NOT_FOUND"));
    await openPage("/p/khon/l/no-such-lane");

    expect(await screen.findByRole("heading", { level: 1, name: th.lanePage.notFound })).toBeTruthy();
  });

  it("shows the error and retries on the button", async () => {
    // A 5xx is retried three times with backoff (7s), past the test timeout; a 4xx is shown at once.
    answer("GET /api/projects/:project/lanes/:lane", apiError(429, "RATE_LIMITED"));
    await openPage("/p/khon/l/h-2");
    expect((await within(screen.getByRole("main")).findByRole("alert")).textContent).toContain(th.errors.api.RATE_LIMITED);

    answerLane(lanePage());
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByRole("heading", { level: 1, name: "Merge approved detector branches" })).toBeTruthy();
  });

  it("goes to Login when the API answers 401", async () => {
    answer("GET /api/projects/:project/lanes/:lane", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/p/khon/l/h-2");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });
});

describe("lane page content", () => {
  it("shows the slug, state, name and the trail through the project and feature", async () => {
    answerLane(lanePage());
    await openPage("/p/khon/l/h-2");

    expect(await screen.findByRole("heading", { level: 1, name: "Merge approved detector branches" })).toBeTruthy();
    expect(screen.getAllByText("h-2").length).toBeGreaterThan(0);
    expect(screen.getByText(th.laneState.running)).toBeTruthy();
    expect(screen.queryByText(th.projectShell.waiting)).toBeNull();
    const trail = within(screen.getByRole("navigation", { name: th.projectShell.breadcrumb }));
    expect(trail.getByRole("link", { name: "Khon" }).getAttribute("href")).toBe("/p/khon");
    expect(trail.getByRole("link", { name: "Detector hardening" }).getAttribute("href")).toBe("/p/khon");
    expect(trail.getByText("h-2").getAttribute("aria-current")).toBe("page");
  });

  it("shows a lane with no slug by its id, labelled as unidentified", async () => {
    answerLane(lanePage({}, { id: "0190aaaa-0000-7000-8000-000000000001", slug: null, state: null }));
    await openPage("/p/khon/l/0190aaaa-0000-7000-8000-000000000001");

    await screen.findByRole("heading", { level: 1, name: "Merge approved detector branches" });
    expect(screen.getByText(th.projectShell.unidentified)).toBeTruthy();
    expect(screen.getByText(th.laneState.unknown)).toBeTruthy();
  });

  it("shows where and how the lane runs", async () => {
    answerLane(lanePage({}, { prUrl: "https://git.example.com/example/khon/pull/7", lastWipAt: AT, notes: "Merged PR 2 and PR 8\nWaiting for the secret" }));
    await openPage("/p/khon/l/h-2");
    await screen.findByRole("region", { name: th.lanePage.run });

    expect(valueNextTo(th.lanePage.run, th.lanePage.repo)).toBe("example-khon");
    expect(valueNextTo(th.lanePage.run, th.lanePage.branch)).toBe("lane/h-2");
    expect(valueNextTo(th.lanePage.run, th.lanePage.model)).toBe(fill(th.lanePage.modelValue, { model: "example-model", effort: "high" }));
    expect(valueNextTo(th.lanePage.run, th.lanePage.attempts)).toBe(fill(th.lanePage.attemptsValue, { count: 4 }));
    expect(valueNextTo(th.lanePage.run, th.lanePage.checkpoint)).toContain(AT_TEXT);
    const pr = panel(th.lanePage.run).getByRole("link", { name: fill(th.lanePage.prLabel, { name: "Merge approved detector branches" }) });
    expect(pr.getAttribute("href")).toBe("https://git.example.com/example/khon/pull/7");

    expect(valueNextTo(th.lanePage.machine, th.lanePage.worktree)).toBe("~/wt/example-khon/h-2");
    expect(valueNextTo(th.lanePage.machine, th.lanePage.dirty)).toBe(fill(th.lanePage.dirtyValue, { count: 2 }));
    expect(valueNextTo(th.lanePage.machine, th.lanePage.unpushed)).toBe(fill(th.lanePage.unpushedValue, { count: 1 }));
    expect(panel(th.lanePage.machine).getByText(fill(th.lanePage.noteAt, { time: AT_TEXT }))).toBeTruthy();
    expect(panel(th.lanePage.machine).getByText(/Merged PR 2 and PR 8/).textContent).toBe("Merged PR 2 and PR 8\nWaiting for the secret");
  });

  it("says what is not known yet", async () => {
    answerLane(lanePage({}, { repo: null, model: null, attempts: null, dirtyFiles: null, notes: null }));
    await openPage("/p/khon/l/h-2");
    await screen.findByRole("region", { name: th.lanePage.run });

    expect(valueNextTo(th.lanePage.run, th.lanePage.repo)).toBe(th.lanePage.unknown);
    expect(valueNextTo(th.lanePage.run, th.lanePage.pr)).toBe(th.lanePage.none);
    expect(valueNextTo(th.lanePage.run, th.lanePage.model)).toBe(th.lanePage.unknown);
    expect(valueNextTo(th.lanePage.run, th.lanePage.checkpoint)).toBe(th.lanePage.none);
    expect(valueNextTo(th.lanePage.machine, th.lanePage.dirty)).toBe(th.lanePage.unknown);
    expect(panel(th.lanePage.machine).getByText(th.lanePage.noNote)).toBeTruthy();
  });

  it("lists the tasks with their status, the checklist placeholder, and the waiting mark on a flagged task", async () => {
    answerLane(
      lanePage(
        {
          tasks: [
            laneTask("t1", { title: "Sync branches", status: "done" }),
            laneTask("t2", { title: "Set the secret", isFlagged: true }),
            laneTask("t3", { title: "Open the PR", status: "pr_open" }),
          ],
        },
        { isWaiting: true },
      ),
    );
    await openPage("/p/khon/l/h-2");

    const tasks = within(await screen.findByRole("region", { name: th.lanePage.tasks }));
    expect(tasks.getByText(fill(th.lanePage.taskCount, { count: 3, done: 1 }))).toBeTruthy();
    const rows = tasks.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      `Sync branches${th.lanePage.noChecklist}${th.taskState.done}`,
      `Set the secret${th.lanePage.noChecklist}${th.projectShell.waiting}`,
      `Open the PR${th.lanePage.noChecklist}${th.taskState.pr_open}`,
    ]);
    expect(screen.getByText(fill(th.lanePage.progress, { done: 1, total: 3 }))).toBeTruthy();
    expect(within(screen.getByRole("heading", { level: 1 }).parentElement as HTMLElement).getByText(th.projectShell.waiting)).toBeTruthy();
  });

  it("shows a task's checklist progress, and the no-checklist caption when it has none", async () => {
    answerLane(
      lanePage({
        tasks: [laneTask("t1", { title: "Half done", checklist: { done: 1, total: 2 } }), laneTask("t2", { title: "All done", checklist: { done: 3, total: 3 } }), laneTask("t3", { title: "Bare" })],
      }),
    );
    await openPage("/p/khon/l/h-2");

    const tasks = within(await screen.findByRole("region", { name: th.lanePage.tasks }));
    const rows = tasks.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([`Half done1/2${th.taskState.in_progress}`, `All done3/3${th.taskState.in_progress}`, `Bare${th.lanePage.noChecklist}${th.taskState.in_progress}`]);
    expect(rows[0]?.querySelector(".em-bar-fill--complete")).toBeNull();
    expect(rows[1]?.querySelector(".em-bar-fill--complete")).not.toBeNull();
  });

  it("sums the checklists of the tasks that have one in the head, leaving out cancelled tasks", async () => {
    answerLane(
      lanePage({
        tasks: [
          laneTask("t1", { checklist: { done: 1, total: 2 } }),
          laneTask("t2", { checklist: { done: 2, total: 3 } }),
          laneTask("t3", { checklist: { done: 4, total: 4 }, status: "cancelled" }),
          laneTask("t4"),
        ],
      }),
    );
    await openPage("/p/khon/l/h-2");

    expect(await screen.findByText(fill(th.lanePage.checklistProgress, { done: 3, total: 5, count: 2 }))).toBeTruthy();
    expect(screen.queryByText(/task เสร็จ/)).toBeNull();
  });

  it("links each task row to its task page", async () => {
    answerLane(lanePage({ tasks: [laneTask("t 1", { title: "Sync branches" })] }));
    await openPage("/p/khon/l/h-2");

    const tasks = within(await screen.findByRole("region", { name: th.lanePage.tasks }));
    expect(tasks.getByRole("link", { name: /Sync branches/ }).getAttribute("href")).toBe("/p/khon/l/h-2/t/t%201");
  });

  it("says so when the lane has no tasks", async () => {
    answerLane(lanePage());
    await openPage("/p/khon/l/h-2");

    expect(await screen.findByText(th.lanePage.tasksEmpty)).toBeTruthy();
  });
});

describe("lane page stale badge", () => {
  it("shows the stale badge next to the state badge", async () => {
    answerLane(lanePage({}, { isStale: true }));
    await openPage("/p/khon/l/h-2");

    expect(await screen.findByText(th.projectShell.stale)).toBeTruthy();
    expect(screen.getByText(th.laneState.running)).toBeTruthy();
  });

  it("shows no stale badge on a lane that is not stale", async () => {
    answerLane(lanePage());
    await openPage("/p/khon/l/h-2");

    await screen.findByRole("heading", { level: 1, name: "Merge approved detector branches" });
    expect(screen.queryByText(th.projectShell.stale)).toBeNull();
  });
});
