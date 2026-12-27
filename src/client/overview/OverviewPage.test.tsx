import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import th from "../i18n/th.json";
import { formatClock } from "../lib/format-date";
import { answer, apiError, signedOut } from "../test/fake-api";
import { answerOverview, NOW, overviewItem, overviewProject, pausedLane, projectWithItems, runningLane, waitingCard } from "../test/overview";
import { openPage } from "../test/render-app";

// The page reads the clock for ages and lock times; the fixtures are built around NOW.
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tiles = () => within(screen.getByRole("group", { name: th.overview.tilesLabel }));
const table = () => within(screen.getByRole("table"));
async function mobile() {
  await screen.findByRole("table");
  return within(document.querySelector(".em-mobile") as HTMLElement);
}
const tileButton = (label: string) => tiles().getByRole("button", { name: new RegExp(`${label}$`) });
const rowNames = () => table().getAllByRole("rowheader").map((cell) => cell.textContent);
const count = (text: string, n: number) => text.replace("{{count}}", String(n));

const attentionProjects = () => [
  overviewProject("flagged", { name: "Flagged", flagCount: 2 }),
  overviewProject("paused", { name: "Paused", hasPaused: true }),
  overviewProject("stale", { name: "Stale", hasStale: true }),
  overviewProject("pronly", { name: "PrOnly", hasOpenPr: true }),
  overviewProject("runonly", { name: "RunOnly", isRunning: true }),
];

describe("overview page states", () => {
  it("sends a signed-out visit to Login", async () => {
    signedOut();
    answerOverview({ waiting: [waitingCard("w1", { title: "Secret flag" })] });
    const router = await openPage("/");

    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByText("Secret flag")).toBeNull();
  });

  it("goes to Login when the overview answers 401", async () => {
    answer("GET /api/overview", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });

  it("shows a loading line, then the error with a retry", async () => {
    answer("GET /api/overview", apiError(429, "RATE_LIMITED"));
    await openPage("/");
    expect((await within(screen.getByRole("main")).findByRole("alert")).textContent).toContain(th.errors.api.RATE_LIMITED);

    answerOverview({});
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByText(th.overview.noProjects)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the header with the update time, an unavailable projects tab and no theme control", async () => {
    answerOverview({});
    await openPage("/");

    expect(await screen.findByText(/^อัปเดต \d{2}:\d{2} น\.$/)).toBeTruthy();
    const tabs = within(screen.getByRole("navigation", { name: th.projectShell.navLabel }));
    expect(tabs.getByRole("link", { name: th.projectShell.overview }).getAttribute("aria-current")).toBe("page");
    expect(tabs.getByText(th.projectShell.projects).getAttribute("aria-disabled")).toBe("true");
    expect(tabs.queryByRole("link", { name: th.projectShell.projects })).toBeNull();
    expect(tabs.getByRole("link", { name: th.projectShell.system }).getAttribute("href")).toBe("/lanes");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("overview heading", () => {
  it("counts what waits on the owner", async () => {
    answerOverview({ waiting: [waitingCard("w1"), waitingCard("w2")] });
    await openPage("/");

    expect(await screen.findByRole("heading", { level: 1, name: th.overview.title })).toBeTruthy();
    expect(screen.getByText(count(th.overview.waitingStrong, 2))).toBeTruthy();
  });

  it("is calm when nothing waits", async () => {
    answerOverview({ projects: [overviewProject("a")] });
    await openPage("/");

    expect(await screen.findByText(th.overview.nothingWaiting)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: th.overview.waitingTitle })).toBeNull();
  });
});

describe("decision cards", () => {
  it("links the chat for an https URL and the task, with the project, lane and reason", async () => {
    answerOverview({ projects: [overviewProject("proj")], waiting: [waitingCard("w1", { title: "Set the secret", reason: "CI fails without it" })] });
    await openPage("/");

    const section = within(await screen.findByRole("region", { name: th.overview.waitingTitle }));
    expect(section.getByRole("link", { name: "Project proj" }).getAttribute("href")).toBe("/p/proj");
    expect(section.getByText("Set the secret")).toBeTruthy();
    expect(section.getByText(th.overview.laneName.replace("{{name}}", "lane-w1"))).toBeTruthy();
    expect(section.getByText(/CI fails without it/)).toBeTruthy();
    expect(section.getByText(th.overview.raisedAt.replace("{{age}}", th.projectShell.ago.hours.replace("{{n}}", "2")))).toBeTruthy();
    const chat = section.getByRole("link", { name: th.overview.openChatLabel.replace("{{title}}", "Set the secret") });
    expect(chat.getAttribute("href")).toBe("https://chat.example.com/desk-w1");
    expect(section.getByRole("link", { name: th.overview.openTaskLabel.replace("{{title}}", "Set the secret") }).getAttribute("href")).toBe("/p/proj/l/lane/t/w1");
  });

  it("renders no chat link for a URL that is not https", async () => {
    answerOverview({ waiting: [waitingCard("w1", { title: "Unsafe", flagChatUrl: "javascript:alert(1)" }), waitingCard("w2", { title: "Plain http", flagChatUrl: "http://chat.example.com/x" })] });
    await openPage("/");

    const section = within(await screen.findByRole("region", { name: th.overview.waitingTitle }));
    expect(section.queryByRole("link", { name: /Unsafe/ })).not.toBeNull(); // only the task link
    expect(section.queryByRole("link", { name: th.overview.openChatLabel.replace("{{title}}", "Unsafe") })).toBeNull();
    expect(section.queryByRole("link", { name: th.overview.openChatLabel.replace("{{title}}", "Plain http") })).toBeNull();
  });

  it("scrolls to the section when the address has its anchor", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    answerOverview({ waiting: [waitingCard("w1")] });
    await openPage("/#overview-waiting");

    await screen.findByRole("region", { name: th.overview.waitingTitle });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("overview-waiting"));
  });
});

describe("what is running now", () => {
  it("shows the run lock and every paused lane", async () => {
    answerOverview({ running: runningLane(), paused: [pausedLane("p1", { laneName: "AdjRW Sweeper" })] });
    await openPage("/");

    const panel = within(await screen.findByRole("region", { name: th.overview.nowTitle }));
    expect(panel.getByText(th.laneState.running)).toBeTruthy();
    expect(panel.getByText(th.overview.lockEnds.replace("{{time}}", formatClock(NOW + 42 * 60_000)).replace("{{left}}", th.overview.lockLeft.minutes.replace("{{n}}", "42")))).toBeTruthy();
    expect(panel.getByText("YNW · acme/ynw · Opus · รันครั้งที่ 3")).toBeTruthy();
    expect(panel.getByRole("link", { name: "secretary-live cutover" }).getAttribute("href")).toBe("/p/ynw/l/secretary-live");
    expect(panel.getByText(th.overview.paused)).toBeTruthy();
    expect(panel.getByText(th.overview.resumeAt.replace("{{time}}", formatClock(NOW + 60 * 60_000)))).toBeTruthy();
    expect(panel.getByRole("link", { name: "AdjRW Sweeper" }).getAttribute("href")).toBe("/p/audimed/l/p1");
    expect(panel.getByText(/Audimed · acme\/audimed · checkpoint ล่าสุด 45 นาทีที่แล้ว/)).toBeTruthy();
    expect(panel.getByRole("link", { name: th.overview.allRuns }).getAttribute("href")).toBe("/lanes");
  });

  it("says so quietly when no lane runs", async () => {
    answerOverview({});
    await openPage("/");

    expect(await screen.findByText(th.overview.nothingRunning)).toBeTruthy();
  });
});

describe("tiles", () => {
  it("count projects, not items", async () => {
    answerOverview({ projects: [overviewProject("a", { flagCount: 5 }), overviewProject("b", { flagCount: 1, hasStale: true }), overviewProject("c", { isRunning: true })] });
    await openPage("/");
    await screen.findByRole("table");

    expect(tileButton(th.overview.tiles.flag).textContent).toBe(`2${th.overview.tiles.flag}`);
    expect(tileButton(th.overview.tiles.run).textContent).toBe(`1${th.overview.tiles.run}`);
    expect(tileButton(th.overview.tiles.stale).textContent).toBe(`1${th.overview.tiles.stale}`);
    expect(tileButton(th.overview.tiles.limit).textContent).toBe(`0${th.overview.tiles.limit}`);
  });

  it("toggle one filter at a time and write it to the address", async () => {
    answerOverview({ projects: attentionProjects() });
    const router = await openPage("/");
    await screen.findByRole("table");

    fireEvent.click(tileButton(th.overview.tiles.pr));
    expect(router.state.location.search).toBe("?s=pr");
    expect(tileButton(th.overview.tiles.pr).getAttribute("aria-pressed")).toBe("true");
    expect(rowNames()).toEqual(["PrOnly"]);

    fireEvent.click(tileButton(th.overview.tiles.run));
    expect(router.state.location.search).toBe("?s=run");
    expect(tileButton(th.overview.tiles.pr).getAttribute("aria-pressed")).toBe("false");
    expect(rowNames()).toEqual(["RunOnly"]);

    fireEvent.click(tileButton(th.overview.tiles.run));
    expect(router.state.location.search).toBe("");
    expect(rowNames()).toHaveLength(5);
  });
});

describe("project table", () => {
  it("shows every column, links the name and marks what needs a look", async () => {
    answerOverview({
      projects: [
        overviewProject("khon", { name: "Khon", repos: ["acme/khon", "acme/khon-ci"], counts: { queue: 2, spec: 10, doing: 3, pr: 1 }, flagCount: 2, hasStale: true, hasPaused: true, hasOpenPr: true }),
        overviewProject("calm", { name: "Calm", repos: [], lastActivityAt: null }),
        overviewProject("live", { name: "Live", isRunning: true }),
      ],
    });
    await openPage("/");

    await screen.findByRole("table");
    expect(table().getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(Object.values(th.overview.columns));
    expect(table().getByRole("link", { name: "Khon" }).getAttribute("href")).toBe("/p/khon");
    const [, khon, calm, live] = table().getAllByRole("row");
    expect(khon?.className).toContain("em-row--hot");
    expect(within(khon as HTMLElement).getByText("acme/khon, acme/khon-ci")).toBeTruthy();
    expect((khon as HTMLElement).textContent).toContain(`${th.overview.flagCount.replace("{{count}}", "2")}${th.overview.paused}${th.overview.stale}`);
    expect(calm?.className).not.toContain("em-row--hot");
    expect((calm as HTMLElement).textContent).toContain(th.overview.quiet);
    expect((calm as HTMLElement).textContent).toContain(th.overview.noRepo);
    expect((live as HTMLElement).textContent).toContain(th.overview.runningNow);
  });

  it("hides a project that only has an open PR or a run when only what needs attention is shown", async () => {
    answerOverview({ projects: attentionProjects() });
    const router = await openPage("/");
    await screen.findByRole("table");

    fireEvent.click(screen.getByRole("button", { name: th.overview.filters.focus }));

    expect(router.state.location.search).toBe("?focus=1");
    expect(rowNames()).toEqual(["Flagged", "Paused", "Stale"]);
  });

  it("finds a project by an item title beyond its fifth item", async () => {
    const items = Array.from({ length: 8 }, (_, index) => overviewItem(`s${index}`, { title: index === 7 ? "Hidden needle" : `Spec ${index}` }));
    answerOverview({ projects: [projectWithItems("deep", { spec: items }, { name: "Deep" }), overviewProject("other", { name: "Other" })] });
    const router = await openPage("/");
    await screen.findByRole("table");

    fireEvent.change(screen.getByRole("searchbox", { name: th.overview.filters.search }), { target: { value: "needle" } });

    expect(rowNames()).toEqual(["Deep"]);
    expect(router.state.location.search).toBe("?q=needle");
  });

  it("replaces the history entry while typing", async () => {
    answerOverview({ projects: [overviewProject("a")] });
    const router = await openPage("/");
    await screen.findByRole("table");

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "a" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ab" } });

    expect(router.state.location.search).toBe("?q=ab");
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("says when no project matches", async () => {
    answerOverview({ projects: [overviewProject("a")] });
    await openPage("/");
    await screen.findByRole("table");

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });

    // The phone layout shows the same notice, so the wide one is read on its own.
    expect(within(document.querySelector(".em-desktop") as HTMLElement).getByText(th.overview.empty)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("filters in the address", () => {
  it("restores the whole view and shows it in the controls", async () => {
    answerOverview({
      projects: [
        projectWithItems("x", { spec: [overviewItem("i1", { title: "Fix abc bug" })] }, { name: "Xray", repos: ["acme/y"], flagCount: 1 }),
        projectWithItems("z", { spec: [overviewItem("i2", { title: "Fix abc bug" })] }, { name: "Zulu", repos: ["acme/y"], flagCount: 1 }),
        overviewProject("w", { name: "Whiskey", repos: ["acme/other"], flagCount: 1 }),
      ],
      doneRecent: [{ projectSlug: "x", finishedAt: NOW - 10 * 24 * 60 * 60 * 1000 }],
    });
    await openPage("/?s=flag&focus=1&q=abc&project=x&repo=acme/y&done=30");
    await screen.findByRole("table");

    expect(rowNames()).toEqual(["Xray"]);
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("abc");
    expect((screen.getByRole("combobox", { name: th.overview.filters.project }) as HTMLSelectElement).value).toBe("x");
    expect((screen.getByRole("combobox", { name: th.overview.filters.repo }) as HTMLSelectElement).value).toBe("acme/y");
    expect((screen.getByRole("combobox", { name: th.overview.filters.done }) as HTMLSelectElement).value).toBe("30");
    expect(screen.getByRole("button", { name: th.overview.filters.focus }).getAttribute("aria-pressed")).toBe("true");
    expect(tileButton(th.overview.tiles.flag).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(th.overview.doneFooter.replace("{{days}}", "30").replace("{{count}}", "1"))).toBeTruthy();
  });

  it("falls back to the defaults for values it does not know", async () => {
    answerOverview({ projects: attentionProjects() });
    await openPage("/?s=nonsense&focus=maybe&done=99");
    await screen.findByRole("table");

    expect(rowNames()).toHaveLength(5);
    expect((screen.getByRole("combobox", { name: th.overview.filters.done }) as HTMLSelectElement).value).toBe("7");
    expect(screen.getByRole("button", { name: th.overview.filters.focus }).getAttribute("aria-pressed")).toBe("false");
  });

  it("counts the finished tasks of the chosen window", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    answerOverview({
      projects: [overviewProject("a")],
      doneRecent: [
        { projectSlug: "a", finishedAt: NOW - 60_000 },
        { projectSlug: "a", finishedAt: NOW - 3 * DAY },
        { projectSlug: "a", finishedAt: NOW - 20 * DAY },
      ],
    });
    await openPage("/");
    await screen.findByRole("table");
    expect(screen.getByText(th.overview.doneFooter.replace("{{days}}", "7").replace("{{count}}", "2"))).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: th.overview.filters.done }), { target: { value: "1" } });
    expect(screen.getByText(th.overview.doneFooter.replace("{{days}}", "1").replace("{{count}}", "1"))).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: th.overview.filters.done }), { target: { value: "30" } });
    expect(screen.getByText(th.overview.doneFooter.replace("{{days}}", "30").replace("{{count}}", "3"))).toBeTruthy();
  });
});

describe("phone layout", () => {
  const items = (prefix: string, n: number) => Array.from({ length: n }, (_, index) => overviewItem(`${prefix}${index}`, { title: `${prefix} ${index}` }));

  it("summarises, leads with the newest flag and the running lane", async () => {
    answerOverview({
      projects: [overviewProject("a", { flagCount: 1, isRunning: true }), overviewProject("b", { hasPaused: true, hasStale: true })],
      waiting: [waitingCard("w1", { title: "Top flag", reason: "Because", projectName: "Alpha" })],
      running: runningLane(),
    });
    await openPage("/");

    const view = await mobile();
    expect(await view.findByText(count(th.overview.mobile.waitingStrong, 1))).toBeTruthy();
    expect(view.getByText(/· รัน 1 · ติดลิมิต 1 · ค้าง 1/)).toBeTruthy();
    expect(view.getByRole("link", { name: /Top flag/ }).getAttribute("href")).toBe("/p/proj/l/lane/t/w1");
    expect(view.getByText(th.overview.mobile.waitingFrom.replace("{{project}}", "Alpha"))).toBeTruthy();
    expect(view.getByText(/^YNW ·/)).toBeTruthy();
    expect(view.getByRole("link", { name: "secretary-live cutover" }).getAttribute("href")).toBe("/p/ynw/l/secretary-live");
    expect(view.getByText(th.overview.mobile.until.replace("{{time}}", formatClock(NOW + 42 * 60_000)))).toBeTruthy();
    expect(view.getByText(th.overview.mobile.accordionHint)).toBeTruthy();
  });

  it("applies the address filters to the list and offers a way to clear them", async () => {
    answerOverview({ projects: [overviewProject("a", { name: "Alpha", flagCount: 1 }), overviewProject("b", { name: "Beta" })] });
    await openPage("/?s=flag");

    const view = await mobile();
    expect([...document.querySelectorAll(".em-mobile .em-m-name")].map((node) => node.textContent)).toEqual(["Alpha"]);
    expect(view.getByText(th.overview.mobile.filtered.replace("{{shown}}", "1").replace("{{total}}", "2"))).toBeTruthy();
    expect(view.getByRole("link", { name: th.overview.mobile.clearFilters }).getAttribute("href")).toBe("/");
  });

  it("shows no filter notice and every project without filters", async () => {
    answerOverview({ projects: [overviewProject("a", { name: "Alpha", flagCount: 1 }), overviewProject("b", { name: "Beta" })] });
    await openPage("/");

    const view = await mobile();
    expect(document.querySelectorAll(".em-mobile .em-m-name")).toHaveLength(2);
    expect(view.queryByRole("link", { name: th.overview.mobile.clearFilters })).toBeNull();
  });

  it("says nothing matches when the filters leave no project", async () => {
    answerOverview({ projects: [overviewProject("b", { name: "Beta" })] });
    await openPage("/?s=flag");

    // No project passes, so the wide layout has no table to wait for.
    await waitFor(() => expect(document.querySelector(".em-mobile .em-empty")).not.toBeNull());
    expect(within(document.querySelector(".em-mobile") as HTMLElement).getByText(th.overview.empty)).toBeTruthy();
  });

  it("opens the projects with a flag and leaves the rest closed", async () => {
    answerOverview({
      projects: [projectWithItems("flagged", { doing: items("F", 2) }, { name: "Flagged", flagCount: 1 }), projectWithItems("quiet", { doing: items("Q", 2) }, { name: "Quiet" })],
    });
    await openPage("/");

    await mobile();
    const [flagged, quiet] = Array.from(document.querySelectorAll<HTMLDetailsElement>(".em-mobile details"));
    expect(flagged?.open).toBe(true);
    expect(quiet?.open).toBe(false);
    expect(within(flagged as HTMLElement).getByText(count(th.overview.mobile.workCount, 2))).toBeTruthy();
    expect(within(flagged as HTMLElement).getByText(th.overview.itemFlag)).toBeTruthy();
  });

  it("lists five items and counts the rest", async () => {
    answerOverview({ projects: [projectWithItems("big", { spec: items("S", 8), doing: items("D", 2) }, { name: "Big", flagCount: 1 })] });
    await openPage("/");

    const project = within((await (await mobile()).findByText("Big")).closest("details") as HTMLElement);
    expect(project.getAllByRole("link")).toHaveLength(2);
    fireEvent.click(project.getByRole("tab", { name: new RegExp(th.overview.mobile.columns.spec) }));

    expect(project.getAllByRole("link").map((link) => link.textContent)).toEqual(["S 0", "S 1", "S 2", "S 3", "S 4"]);
    expect(project.getByText(count(th.overview.mobile.more, 3))).toBeTruthy();
  });

  it("marks flagged and stale items", async () => {
    answerOverview({
      projects: [projectWithItems("p", { doing: [overviewItem("a", { title: "Flagged one", isFlagged: true }), overviewItem("b", { title: "Stale one", isStale: true })] }, { name: "P", flagCount: 1 })],
    });
    await openPage("/");

    const project = within((await (await mobile()).findByText("P")).closest("details") as HTMLElement);
    expect(project.getByRole("link", { name: /Flagged one/ }).textContent).toContain(th.overview.itemFlag);
    expect(project.getByRole("link", { name: /Stale one/ }).textContent).toContain(th.overview.itemStale);
  });
});
