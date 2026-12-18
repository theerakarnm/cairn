import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "../../worker/board/shape-project";
import th from "../i18n/th.json";
import { answer, apiError, requestsTo, signedOut } from "../test/fake-api";
import { answerTask, taskPage } from "../test/project";
import { openPage } from "../test/render-app";

// 2023-11-14T22:13:20Z, which is 15 Nov 2023 05:13 in Bangkok.
const AT = 1_700_000_000_000;
const AT_TEXT = "15 พ.ย. 2566 05:13";
const HOUR = 3_600_000;
const PR_URL = "https://git.example.com/example/khon/pull/7";

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((result, [name, value]) => result.replace(`{{${name}}}`, String(value)), text);

const region = (name: string) => within(screen.getByRole("region", { name }));

const trail = () => within(screen.getByRole("navigation", { name: th.projectShell.breadcrumb }));

describe("task page states", () => {
  it("shows the task id, the trail to its project and a loading line while it loads", async () => {
    answer("GET /api/projects/:project/lanes/:lane/tasks/:task", () => new Promise(() => {}));
    await openPage("/p/khon/l/h-2/t/t1");

    expect(screen.getByRole("heading", { level: 1, name: "t1" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(th.projectShell.loading);
    expect(trail().getByRole("link", { name: "khon" }).getAttribute("href")).toBe("/p/khon");
  });

  it("asks for the task with each part of the address encoded", async () => {
    answer("GET /api/projects/:project/lanes/:lane/tasks/:task", () => new Promise(() => {}));
    await openPage("/p/khon/l/old%20lane/t/t%201");

    expect(requestsTo("GET /api/projects/khon/lanes/old%20lane/tasks/t%201")).toHaveLength(1);
  });

  it("says the task is not found when the API answers 404", async () => {
    answer("GET /api/projects/:project/lanes/:lane/tasks/:task", apiError(404, "NOT_FOUND"));
    await openPage("/p/khon/l/h-2/t/no-such-task");

    expect(await screen.findByRole("heading", { level: 1, name: th.taskPage.notFound })).toBeTruthy();
  });

  it("shows the error and retries on the button", async () => {
    // A 4xx is shown at once; a 5xx would be retried past the test timeout.
    answer("GET /api/projects/:project/lanes/:lane/tasks/:task", apiError(429, "RATE_LIMITED"));
    await openPage("/p/khon/l/h-2/t/t1");
    expect((await within(screen.getByRole("main")).findByRole("alert")).textContent).toContain(th.errors.api.RATE_LIMITED);

    answerTask(taskPage());
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByRole("heading", { level: 1, name: "Set the CI secret" })).toBeTruthy();
  });

  it("goes to Login when the API answers 401", async () => {
    answer("GET /api/projects/:project/lanes/:lane/tasks/:task", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/p/khon/l/h-2/t/t1");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });
});

describe("task page content", () => {
  it("shows the title, the status and the trail through the project, feature and lane", async () => {
    answerTask(taskPage({}, { status: "pr_open" }));
    await openPage("/p/khon/l/h-2/t/t1");

    expect(await screen.findByRole("heading", { level: 1, name: "Set the CI secret" })).toBeTruthy();
    expect(screen.getByText(th.taskState.pr_open)).toBeTruthy();
    expect(trail().getByRole("link", { name: "Khon" }).getAttribute("href")).toBe("/p/khon");
    expect(trail().getByRole("link", { name: "Detector hardening" }).getAttribute("href")).toBe("/p/khon");
    expect(trail().getByRole("link", { name: "h-2" }).getAttribute("href")).toBe("/p/khon/l/h-2");
    expect(trail().getByText("Set the CI secret").getAttribute("aria-current")).toBe("page");
  });

  it("leaves the feature out of the trail when the task has none", async () => {
    answerTask(taskPage({ feature: null, lane: { id: "0190aaaa-0000-7000-8000-000000000001", slug: null, name: "Old lane" } }));
    await openPage("/p/khon/l/0190aaaa-0000-7000-8000-000000000001/t/t1");

    await screen.findByRole("heading", { level: 1, name: "Set the CI secret" });
    expect(trail().getAllByRole("link").map((link) => link.textContent)).toEqual([th.projectShell.overview, "Khon", "0190aaaa-0000-7000-8000-000000000001"]);
  });

  it("shows the description as plain text with its line breaks", async () => {
    answerTask(taskPage({}, { description: "Set HF_TOKEN in the repo\n<b>then</b> rerun CI" }));
    await openPage("/p/khon/l/h-2/t/t1");

    const text = (await screen.findByRole("region", { name: th.taskPage.description })).querySelector("p");
    expect(text?.textContent).toBe("Set HF_TOKEN in the repo\n<b>then</b> rerun CI");
    expect(text?.querySelector("b")).toBeNull();
  });

  it("says so when the task has no description", async () => {
    answerTask(taskPage());
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("region", { name: th.taskPage.description });

    expect(region(th.taskPage.description).getByText(th.taskPage.descriptionEmpty)).toBeTruthy();
  });

  it("shows the flag note with its time and reason, and the waiting mark, when a flag is up", async () => {
    answerTask(taskPage({}, { isFlagged: true, flag: { reason: "Set the secret\nthen tell me", raisedAt: AT } }));
    await openPage("/p/khon/l/h-2/t/t1");

    const note = within(await screen.findByRole("note"));
    expect(note.getByText(fill(th.taskPage.flagTitle, { time: AT_TEXT }))).toBeTruthy();
    expect(note.getByText(/Set the secret/).textContent).toBe("Set the secret\nthen tell me");
    expect(screen.getByText(th.projectShell.waiting)).toBeTruthy();
  });

  it("shows no flag note and no waiting mark when no flag is up", async () => {
    answerTask(taskPage());
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("heading", { level: 1, name: "Set the CI secret" });

    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByText(th.projectShell.waiting)).toBeNull();
  });

  it("links the PR, the chat and names the repo", async () => {
    answerTask(taskPage({}, { prUrl: PR_URL }));
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("heading", { level: 1, name: "Set the CI secret" });

    expect(screen.getByRole("link", { name: fill(th.taskPage.prLinkLabel, { title: "Set the CI secret" }) }).getAttribute("href")).toBe(PR_URL);
    const prButton = screen.getByRole("link", { name: fill(th.taskPage.prButtonLabel, { title: "Set the CI secret" }) });
    expect(prButton.getAttribute("href")).toBe(PR_URL);
    expect(prButton.getAttribute("rel")).toBe("noopener noreferrer");
    const chat = screen.getByRole("link", { name: fill(th.taskPage.chatLabel, { title: "Set the CI secret" }) });
    expect(chat.getAttribute("href")).toBe("https://chat.example.com/thread/1");
    expect(chat.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("example/khon")).toBeTruthy();
  });

  it("renders no javascript: link for a PR or chat URL that is not https", async () => {
    answerTask(taskPage({}, { prUrl: "javascript:alert(1)", chatUrl: "javascript:alert(2)" }));
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("heading", { level: 1, name: "Set the CI secret" });

    expect(document.querySelectorAll('a[href^="javascript"]').length).toBe(0);
    expect(screen.queryByRole("link", { name: fill(th.taskPage.prLinkLabel, { title: "Set the CI secret" }) })).toBeNull();
    expect(screen.queryByRole("link", { name: fill(th.taskPage.prButtonLabel, { title: "Set the CI secret" }) })).toBeNull();
    expect(screen.queryByRole("link", { name: fill(th.taskPage.chatLabel, { title: "Set the CI secret" }) })).toBeNull();
  });

  it("shows no PR links and no repo when there are none", async () => {
    answerTask(taskPage({ repo: null }));
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("heading", { level: 1, name: "Set the CI secret" });

    expect(screen.queryByRole("link", { name: fill(th.taskPage.prLinkLabel, { title: "Set the CI secret" }) })).toBeNull();
    expect(screen.queryByRole("link", { name: fill(th.taskPage.prButtonLabel, { title: "Set the CI secret" }) })).toBeNull();
    expect(screen.queryByText("example/khon")).toBeNull();
    expect(screen.getByRole("link", { name: fill(th.taskPage.chatLabel, { title: "Set the CI secret" }) })).toBeTruthy();
  });

  it("says the task has no checklist yet", async () => {
    answerTask(taskPage());
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("region", { name: th.taskPage.checklist });

    expect(region(th.taskPage.checklist).getByText(th.taskPage.checklistEmpty)).toBeTruthy();
  });

  it("lists the checklist in order with the time each item was ticked, and the progress", async () => {
    answerTask(
      taskPage({
        checklist: [
          { id: "c1", text: "Find the failing step", doneAt: AT },
          { id: "c2", text: "Set the secret", doneAt: null },
        ],
      }),
    );
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("region", { name: th.taskPage.checklist });

    const panel = region(th.taskPage.checklist);
    expect(panel.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      `Find the failing step${fill(th.taskPage.tickedAt, { time: "05:13" })}`,
      `Set the secret${th.taskPage.unticked}`,
    ]);
    expect(panel.getByRole("img", { name: th.taskPage.ticked })).toBeTruthy();
    expect(panel.getAllByRole("img", { name: th.taskPage.unticked })).toHaveLength(1);
    expect(panel.getByText(fill(th.taskPage.checklistProgress, { done: 1, total: 2 }))).toBeTruthy();
    expect(panel.queryByText(th.taskPage.checklistEmpty)).toBeNull();
    expect(document.querySelector(".em-bar-fill--complete")).toBeNull();
  });

  it("marks the checklist bar complete when every item is ticked", async () => {
    answerTask(taskPage({ checklist: [{ id: "c1", text: "Only step", doneAt: AT }] }));
    await openPage("/p/khon/l/h-2/t/t1");
    await screen.findByRole("region", { name: th.taskPage.checklist });

    expect(region(th.taskPage.checklist).getByText(fill(th.taskPage.checklistProgress, { done: 1, total: 1 }))).toBeTruthy();
    expect(document.querySelector(".em-checklist-head .em-bar-fill--complete")).not.toBeNull();
  });

  it("lists the timeline in order, names a kind it does not know, and shows what is still to come", async () => {
    const timeline = [
      { kind: "created", at: AT },
      { kind: "pr_opened", at: AT + HOUR },
      { kind: "reviewed_by_owner", at: AT + 2 * HOUR },
      { kind: "flag_raised", at: AT + 3 * HOUR },
    ] as unknown as TimelineEntry[];
    answerTask(taskPage({ timeline }));
    await openPage("/p/khon/l/h-2/t/t1");

    const items = (await screen.findByRole("region", { name: th.taskPage.timeline })).querySelectorAll("li");
    expect([...items].map((item) => item.textContent)).toEqual([
      `${th.taskPage.event.created}${AT_TEXT}`,
      `${th.taskPage.event.pr_opened}15 พ.ย. 2566 06:13`,
      `${th.taskPage.event.unknown}15 พ.ย. 2566 07:13`,
      `${th.taskPage.event.flag_raised}15 พ.ย. 2566 08:13`,
      `${th.taskPage.event.finished}${th.taskPage.notFinished}`,
    ]);
  });

  it("marks the moves GitHub made, and names no one for other writers or a role it does not know", async () => {
    const timeline = [
      { kind: "created", at: AT, actorRole: "github" },
      { kind: "pr_opened", at: AT + HOUR, actorRole: "coordinator" },
      { kind: "pr_updated", at: AT + 2 * HOUR, actorRole: "release_bot" },
      { kind: "finished", at: AT + 3 * HOUR, actorRole: "github" },
    ] as unknown as TimelineEntry[];
    answerTask(taskPage({ timeline }, { status: "done", finishedAt: AT + 3 * HOUR }));
    await openPage("/p/khon/l/h-2/t/t1");

    const items = (await screen.findByRole("region", { name: th.taskPage.timeline })).querySelectorAll("li");
    expect([...items].map((item) => item.textContent)).toEqual([
      `${th.taskPage.event.created}${AT_TEXT}${th.taskPage.actor.github}`,
      `${th.taskPage.event.pr_opened}15 พ.ย. 2566 06:13`,
      `${th.taskPage.event.pr_updated}15 พ.ย. 2566 07:13`,
      `${th.taskPage.event.finished}15 พ.ย. 2566 08:13${th.taskPage.actor.github}`,
    ]);
    expect(document.body.textContent).not.toContain("release_bot");
    expect(document.body.textContent).not.toContain("coordinator");
  });

  it("ends the timeline at the finish of a done task", async () => {
    answerTask(taskPage({ timeline: [{ kind: "created", at: AT, actorRole: "coordinator" }, { kind: "finished", at: AT + HOUR, actorRole: "coordinator" }] }, { status: "done", finishedAt: AT + HOUR }));
    await openPage("/p/khon/l/h-2/t/t1");

    const items = (await screen.findByRole("region", { name: th.taskPage.timeline })).querySelectorAll("li");
    expect([...items].map((item) => item.textContent)).toEqual([`${th.taskPage.event.created}${AT_TEXT}`, `${th.taskPage.event.finished}15 พ.ย. 2566 06:13`]);
  });
});
