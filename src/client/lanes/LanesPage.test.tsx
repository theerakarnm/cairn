import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, signedOut } from "../test/fake-api";
import { answerLanes, deletableLane, pausedLane, staleLane } from "../test/lanes";
import { openPage } from "../test/render-app";

// 2023-11-14T22:13:20Z, which is 15 Nov 2023 05:13 in Bangkok.
const AT = 1_700_000_000_000;
const AT_TEXT = "15 พ.ย. 2566 05:13";

const count = (text: string, n: number) => text.replace("{{count}}", String(n));
const section = (name: string) => screen.findByRole("region", { name });

describe("lanes page states", () => {
  it("shows the title, the overview tab and a loading line while it loads", async () => {
    answer("GET /api/lanes", () => new Promise(() => {}));
    await openPage("/lanes");

    expect(screen.getByRole("heading", { level: 1, name: th.lanes.title })).toBeTruthy();
    expect(screen.getByRole("link", { name: th.projectShell.overview }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("status").textContent).toBe(th.lanes.loading);
  });

  it("shows the error and retries on the button", async () => {
    answer("GET /api/lanes", apiError(429, "RATE_LIMITED"));
    await openPage("/lanes");
    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(alert.textContent).toContain(th.errors.api.RATE_LIMITED);

    answerLanes({});
    fireEvent.click(screen.getByRole("button", { name: th.lanes.retry }));

    expect(await screen.findByText(th.lanes.banner.free)).toBeTruthy();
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
    answerLanes({ paused: [pausedLane("p1", { firstNoteLine: "Secret note" })] });
    const router = await openPage("/lanes");

    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByText("Secret note")).toBeNull();
  });
});

describe("lanes page content", () => {
  it("shows the banner, the waiting link, then paused, deletable and stale in order", async () => {
    answerLanes({ paused: [pausedLane("p1")], deletable: [deletableLane("d1")], stale: [staleLane("s1")] });
    await openPage("/lanes");
    await screen.findByText(th.lanes.banner.free);

    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([th.lanes.banner.free, count(th.lanes.pausedTitle, 1), count(th.lanes.deletableTitle, 1), count(th.lanes.staleTitle, 1)]);
    const waiting = screen.getByRole("link", { name: th.lanes.waitingLink });
    expect(waiting.getAttribute("href")).toBe("/#overview-waiting");
    const banner = screen.getByRole("heading", { name: th.lanes.banner.free });
    const paused = screen.getByRole("heading", { name: count(th.lanes.pausedTitle, 1) });
    expect(banner.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(waiting.compareDocumentPosition(paused) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the blocked banner with the resume time in Bangkok time", async () => {
    answerLanes({ banner: { kind: "blocked", resumeAfter: AT } });
    await openPage("/lanes");

    expect(await screen.findByRole("heading", { level: 2, name: th.lanes.banner.blocked.replace("{{time}}", AT_TEXT) })).toBeTruthy();
  });

  it("names the lane, project, repo, path and lease end in the running banner", async () => {
    answerLanes({
      banner: { kind: "running", laneName: "lane-a", projectName: "Alpha", repo: "example/alpha", worktreePath: "/work/example/a", leaseExpiresAt: AT, model: null, startedAt: null },
    });
    await openPage("/lanes");

    const banner = await section(th.lanes.banner.running.replace("{{lane}}", "lane-a"));
    expect(within(banner).getByText(th.lanes.banner.project.replace("{{name}}", "Alpha"))).toBeTruthy();
    expect(within(banner).getByText(th.lanes.banner.repo.replace("{{repo}}", "example/alpha"))).toBeTruthy();
    expect(within(banner).getByText(th.lanes.banner.path.replace("{{path}}", "/work/example/a"))).toBeTruthy();
    expect(within(banner).getByText(th.lanes.banner.leaseEnds.replace("{{time}}", AT_TEXT))).toBeTruthy();
  });

  it("shows a paused row with its checkpoint, first note line, repo and resume time", async () => {
    answerLanes({
      paused: [
        pausedLane("p1", { projectName: "Alpha", repo: "example/alpha", lastCheckpointAt: AT, firstNoteLine: "Next: wire the form", resumeAfter: AT + 3_600_000 }),
        pausedLane("p2", { laneName: "lane-two" }),
      ],
    });
    await openPage("/lanes");

    const list = within(await section(count(th.lanes.pausedTitle, 2)));
    const [first, second] = list.getAllByRole("listitem");
    expect(first?.textContent).toContain("lane-p1");
    expect(first?.textContent).toContain("Alpha");
    expect(first?.textContent).toContain("example/alpha");
    expect(first?.textContent).toContain(th.lanes.checkpointAt.replace("{{time}}", AT_TEXT));
    expect(first?.textContent).toContain("Next: wire the form");
    expect(first?.textContent).toContain(th.lanes.resumeAt.replace("{{time}}", "15 พ.ย. 2566 06:13"));
    expect(second?.textContent).toContain(th.lanes.noCheckpoint);
    expect(second?.textContent).toContain(th.lanes.resumeUnknown);
  });

  it("shows a deletable row with its path, outcome and closed time", async () => {
    answerLanes({ deletable: [deletableLane("d1", { outcome: "dropped", worktreePath: "/work/example/d1", closedAt: AT })] });
    await openPage("/lanes");

    const row = within(await section(count(th.lanes.deletableTitle, 1))).getByRole("listitem");
    expect(row.textContent).toContain("/work/example/d1");
    expect(row.textContent).toContain(th.lanes.outcome.dropped);
    expect(row.textContent).toContain(th.lanes.closedAt.replace("{{time}}", AT_TEXT));
  });

  it("shows a stale row with its reason, checkpoint and unpushed count, and none for a missing path", async () => {
    answerLanes({
      stale: [
        staleLane("s1", { reason: "unpushed_old", lastCheckpointAt: AT, unpushedCommits: 3 }),
        staleLane("s2", { reason: "run_expired", worktreePath: null }),
      ],
    });
    await openPage("/lanes");

    const [first, second] = within(await section(count(th.lanes.staleTitle, 2))).getAllByRole("listitem");
    expect(first?.textContent).toContain(th.lanes.reason.unpushed_old);
    expect(first?.textContent).toContain(th.lanes.checkpointAt.replace("{{time}}", AT_TEXT));
    expect(first?.textContent).toContain(th.lanes.unpushed.replace("{{count}}", "3"));
    expect(second?.textContent).toContain(th.lanes.reason.run_expired);
    expect(second?.textContent).toContain(th.lanes.noPath);
    expect(second?.textContent).toContain(th.lanes.noCheckpoint);
    expect(second?.textContent).not.toContain(th.lanes.unpushed.replace(": {{count}}", ""));
  });

  it("says so for each empty list", async () => {
    answerLanes({});
    await openPage("/lanes");

    expect(await screen.findByText(th.lanes.pausedEmpty)).toBeTruthy();
    expect(screen.getByText(th.lanes.deletableEmpty)).toBeTruthy();
    expect(screen.getByText(th.lanes.staleEmpty)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: count(th.lanes.pausedTitle, 0) })).toBeTruthy();
  });
});
