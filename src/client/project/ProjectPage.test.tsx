import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, requestsTo, signedOut } from "../test/fake-api";
import { answerProject, feature, laneSummary, projectPage } from "../test/project";
import { openPage } from "../test/render-app";

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((result, [name, value]) => result.replace(`{{${name}}}`, String(value)), text);

describe("project page states", () => {
  it("shows the slug, the top tabs and a loading line while it loads", async () => {
    answer("GET /api/projects/:project", () => new Promise(() => {}));
    await openPage("/p/khon");

    expect(screen.getByRole("heading", { level: 1, name: "khon" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(th.projectShell.loading);
    const tabs = within(screen.getByRole("navigation", { name: th.projectShell.navLabel }));
    expect(tabs.getByRole("link", { name: th.projectShell.overview }).getAttribute("href")).toBe("/");
    expect(tabs.getByRole("link", { name: th.projectShell.projects }).getAttribute("aria-current")).toBe("page");
    expect(tabs.getByRole("link", { name: th.projectShell.system }).getAttribute("href")).toBe("/lanes");
  });

  it("says the project is not found when the API answers 404", async () => {
    answer("GET /api/projects/:project", apiError(404, "NOT_FOUND"));
    await openPage("/p/no-such-project");

    expect(await screen.findByRole("heading", { level: 1, name: th.projectPage.notFound })).toBeTruthy();
    expect(screen.getByRole("link", { name: th.projectShell.backToOverview }).getAttribute("href")).toBe("/");
  });

  it("shows the error and retries on the button", async () => {
    answer("GET /api/projects/:project", apiError(429, "RATE_LIMITED"));
    await openPage("/p/khon");
    expect((await within(screen.getByRole("main")).findByRole("alert")).textContent).toContain(th.errors.api.RATE_LIMITED);

    answerProject(projectPage());
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByRole("heading", { level: 1, name: "Khon" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes to Login when the API answers 401", async () => {
    answer("GET /api/projects/:project", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/p/khon");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });

  it("sends a signed-out visit to Login and asks for nothing", async () => {
    signedOut();
    answerProject(projectPage());
    const router = await openPage("/p/khon");

    expect(router.state.location.pathname).toBe("/login");
    expect(requestsTo("GET /api/projects/khon")).toEqual([]);
  });
});

describe("project page content", () => {
  it("shows the name, repos, size, board counts and the trail back to the overview", async () => {
    answerProject(projectPage({ repos: ["example/api", "example/web"], features: [feature("f1", { lanes: [laneSummary("a"), laneSummary("b")] })] }));
    await openPage("/p/khon");

    expect(await screen.findByRole("heading", { level: 1, name: "Khon" })).toBeTruthy();
    expect(screen.getByText("example/api, example/web")).toBeTruthy();
    expect(screen.getByText(fill(th.projectPage.size, { features: 1, lanes: 2 }))).toBeTruthy();
    const stats = screen.getAllByRole("listitem").slice(0, 4).map((item) => item.textContent);
    expect(stats).toEqual([`2${th.projectPage.counts.queue}`, `10${th.projectPage.counts.spec}`, `3${th.projectPage.counts.inProgress}`, `1${th.projectPage.counts.prOpen}`]);
    const trail = within(screen.getByRole("navigation", { name: th.projectShell.breadcrumb }));
    expect(trail.getByRole("link", { name: th.projectShell.overview }).getAttribute("href")).toBe("/");
    expect(trail.getByText("Khon").getAttribute("aria-current")).toBe("page");
  });

  it("says so when no lane has a repo", async () => {
    answerProject(projectPage({ repos: [] }));
    await openPage("/p/khon");

    expect(await screen.findByText(th.projectPage.noRepo)).toBeTruthy();
  });

  it("leads from the newest flag to the lane of the flagged task", async () => {
    answerProject(
      projectPage({
        waiting: [
          { kind: "task", id: "t1", title: "Set the secret", reason: "Set the token in the repo", lane: { id: "l1", slug: "h-2" } },
          { kind: "backlog_item", id: "f1", title: "Feature", reason: "Older question" },
        ],
      }),
    );
    await openPage("/p/khon");

    const callout = await screen.findByRole("link", { name: /Set the token in the repo/ });
    expect(callout.textContent).toContain(fill(th.projectPage.waitingCount, { count: 2 }));
    expect(callout.getAttribute("href")).toBe("/p/khon/l/h-2");
  });

  it("opens a feature on click to show its lanes, linked by slug, with their task counts and states", async () => {
    answerProject(
      projectPage({ features: [feature("f1", { title: "Gateway", closedLanes: 1, lanes: [laneSummary("a", { state: "merged", tasksDone: 4, tasksTotal: 4 }), laneSummary("b")] })] }),
    );
    await openPage("/p/khon");
    const button = await screen.findByRole("button", { name: /Gateway/ });

    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.textContent).toContain(th.projectPage.normal);
    expect(screen.queryByRole("link", { name: /Lane a/ })).toBeNull();

    fireEvent.click(button);

    expect(button.getAttribute("aria-expanded")).toBe("true");
    const laneA = screen.getByRole("link", { name: /Lane a/ });
    expect(laneA.getAttribute("href")).toBe("/p/khon/l/lane-a");
    expect(laneA.textContent).toContain(fill(th.projectPage.laneTasks, { done: 4, total: 4 }));
    expect(laneA.textContent).toContain(th.laneState.merged);
    expect(screen.getByRole("link", { name: /Lane b/ }).textContent).toContain(th.laneState.running);
    expect(button.textContent).toContain(`1/2 ${th.projectPage.lanesClosed}`);
  });

  it("starts a waiting feature open and marks it and its waiting lane", async () => {
    answerProject(projectPage({ features: [feature("f1", { title: "Hardening", isWaiting: true, lanes: [laneSummary("a", { isWaiting: true })] })] }));
    await openPage("/p/khon");

    const button = await screen.findByRole("button", { name: /Hardening/ });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent).toContain(th.projectShell.waiting);
    const lane = screen.getByRole("link", { name: /Lane a/ });
    expect(lane.textContent).toContain(th.projectShell.waiting);
    expect(lane.textContent).not.toContain(th.laneState.running);
  });

  it("shows a lane without a slug by its id, labelled as unidentified, and links to it by the encoded id", async () => {
    answerProject(projectPage({ features: [feature("f1", { title: "Old work", isWaiting: true, lanes: [laneSummary("old lane/1", { slug: null, isWaiting: true })] })] }));
    await openPage("/p/khon");

    const lane = await screen.findByRole("link", { name: /Lane old lane\/1/ });
    expect(lane.textContent).toContain("old lane/1");
    expect(lane.textContent).toContain(th.projectShell.unidentified);
    expect(lane.getAttribute("href")).toBe("/p/khon/l/old%20lane%2F1");
  });

  it("says what a feature with no lanes is waiting for", async () => {
    answerProject(projectPage({ features: [feature("f1", { title: "Queued idea", column: "queue" })] }));
    await openPage("/p/khon");

    expect((await screen.findByRole("button", { name: /Queued idea/ })).textContent).toContain(th.projectPage.column.queue);
  });

  it("keeps lanes with no feature in their own group", async () => {
    answerProject(projectPage({ unfiledLanes: [laneSummary("lost")] }));
    await openPage("/p/khon");

    expect(await screen.findByText(th.projectPage.unfiled)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Lane lost/ }).getAttribute("href")).toBe("/p/khon/l/lane-lost");
  });

  it("moves finished features to the done tab, and lists every lane on the lanes tab", async () => {
    answerProject(
      projectPage({
        features: [feature("f1", { title: "Open work", lanes: [laneSummary("a")] }), feature("f2", { title: "Shipped", isDone: true, closedLanes: 1, lanes: [laneSummary("b", { state: "merged" })] })],
        unfiledLanes: [laneSummary("lost")],
      }),
    );
    const router = await openPage("/p/khon");
    await screen.findByRole("button", { name: /Open work/ });
    expect(screen.queryByRole("button", { name: /Shipped/ })).toBeNull();
    expect(screen.getByText(th.projectPage.expandHint)).toBeTruthy();

    const views = within(screen.getByRole("navigation", { name: th.projectPage.tabs.label }));
    fireEvent.click(views.getByRole("link", { name: fill(th.projectPage.tabs.done, { count: 1 }) }));

    expect(await screen.findByRole("button", { name: /Shipped/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Open work/ })).toBeNull();
    expect(router.state.location.search).toBe("?tab=done");

    fireEvent.click(views.getByRole("link", { name: th.projectPage.tabs.lanes }));

    expect((await screen.findAllByRole("link", { name: /^lane-/ })).map((link) => link.getAttribute("href"))).toEqual(["/p/khon/l/lane-a", "/p/khon/l/lane-b", "/p/khon/l/lane-lost"]);
    expect(views.getByRole("link", { name: th.projectPage.tabs.lanes }).getAttribute("aria-current")).toBe("page");
  });

  it("says so for an empty features tab", async () => {
    answerProject(projectPage());
    await openPage("/p/khon");

    expect(await screen.findByText(th.projectPage.featuresEmpty)).toBeTruthy();
  });
});

describe("project page stale badges", () => {
  it("marks a feature with a stale lane, and only that one", async () => {
    answerProject(projectPage({ features: [feature("f1", { title: "Gateway", hasStale: true }), feature("f2", { title: "Quiet" })] }));
    await openPage("/p/khon");

    expect((await screen.findByRole("button", { name: /Gateway/ })).textContent).toContain(th.projectShell.stale);
    expect(screen.getByRole("button", { name: /Quiet/ }).textContent).not.toContain(th.projectShell.stale);
  });

  it("marks a stale lane inside a feature and in the unfiled lanes, keeping its state badge", async () => {
    answerProject(
      projectPage({
        features: [feature("f1", { title: "Gateway", hasStale: true, lanes: [laneSummary("a", { isStale: true }), laneSummary("b")] })],
        unfiledLanes: [laneSummary("c", { isStale: true, state: "idle" })],
      }),
    );
    await openPage("/p/khon");
    fireEvent.click(await screen.findByRole("button", { name: /Gateway/ }));

    const laneA = screen.getByRole("link", { name: /Lane a/ });
    expect(laneA.textContent).toContain(th.projectShell.staleShort);
    expect(laneA.textContent).toContain(th.laneState.running);
    expect(screen.getByRole("link", { name: /Lane b/ }).textContent).not.toContain(th.projectShell.staleShort);
    expect(screen.getByRole("link", { name: /Lane c/ }).textContent).toContain(th.projectShell.staleShort);
  });
});
