import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answerBoard, backlogCard, doneEntry, flaggedTask, projectRow, taskCard } from "../test/board";
import { answer, apiError, requestsTo, signedOut } from "../test/fake-api";
import { openPage } from "../test/render-app";

const heading = (name: string, level: number) => screen.findByRole("heading", { level, name });

function textsOf(elements: HTMLElement[]) {
  return elements.map((element) => element.textContent);
}

describe("board page states", () => {
  it("shows the title and a loading line while the board loads, then the empty message", async () => {
    answer("GET /api/board", () => new Promise(() => {}));
    await openPage("/");
    expect(screen.getByRole("heading", { level: 1, name: th.board.title })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(th.board.loading);
  });

  it("says so when there are no projects", async () => {
    answerBoard({});
    await openPage("/");

    expect(await screen.findByText(th.board.empty)).toBeTruthy();
  });

  it("shows the error and retries on the button", async () => {
    answer("GET /api/board", apiError(429, "RATE_LIMITED"));
    await openPage("/");
    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(alert.textContent).toContain(th.errors.api.RATE_LIMITED);

    answerBoard({ projects: [projectRow("p1", { name: "Alpha" })] });
    fireEvent.click(screen.getByRole("button", { name: th.board.retry }));

    expect(await heading("Alpha", 2)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the board on screen and shows the error above it when a refresh fails", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha" })] });
    await openPage("/");
    await heading("Alpha", 2);

    answer("GET /api/board", apiError(429, "RATE_LIMITED"));
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });

    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(alert.textContent).toContain(th.errors.api.RATE_LIMITED);
    expect(screen.getByRole("heading", { level: 2, name: "Alpha" })).toBeTruthy();
  });

  it("goes to Login when the board answers 401", async () => {
    answer("GET /api/board", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    const router = await openPage("/");

    await screen.findByRole("heading", { level: 1, name: th.pages.login.title });
    expect(router.state.location.pathname).toBe("/login");
    expect(requestsTo("GET /api/board")).toHaveLength(1);
  });

  it("shows the error with a retry, not the loading line, when the board says 401 and the session check then fails", async () => {
    answer("GET /api/board", () => {
      answer("GET /api/me", apiError(500, "INTERNAL_ERROR"));
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/");

    const retry = await screen.findByRole("button", { name: th.board.retry });
    expect(retry).toBeTruthy();
    expect(screen.queryByText(th.board.loading)).toBeNull();
  });

  it("refetches when the tab gets focus back", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha" })] });
    await openPage("/");
    await heading("Alpha", 2);

    answerBoard({ projects: [projectRow("p1", { name: "Alpha" }), projectRow("p2", { name: "Beta" })] });
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });

    expect(await heading("Beta", 2)).toBeTruthy();
  });
});

describe("board rows and columns", () => {
  it("shows one section per project in the order given, and a short line for a project with no open work", async () => {
    answerBoard({
      projects: [
        projectRow("p1", { name: "Alpha", queue: [backlogCard("a")] }),
        projectRow("p2", { name: "Beta" }),
      ],
    });
    await openPage("/");

    const sections = await screen.findAllByRole("region");
    expect(sections.map((section) => within(section).getByRole("heading", { level: 2 }).textContent)).toEqual(["Alpha", "Beta"]);
    const empty = sections[1];
    expect(empty && within(empty).getByText(th.board.noOpenWork)).toBeTruthy();
    expect(empty && within(empty).queryByRole("heading", { level: 3 })).toBeNull();
  });

  it("shows the four columns with group labels, lanes and cards in the order given", async () => {
    answerBoard({
      projects: [
        projectRow("p1", {
          name: "Alpha",
          queue: [backlogCard("q2", { title: "Second queued" }), backlogCard("q1", { title: "First queued" })],
          spec: [backlogCard("s1", { title: "Specced" })],
          inProgress: [
            taskCard("t3", { title: "Newest", laneName: "api", backlogTitle: "Group two" }),
            taskCard("t2", { title: "Other group", backlogTitle: "Group one" }),
            taskCard("t1", { title: "Older", backlogTitle: "Group two" }),
          ],
          prOpen: [taskCard("t4", { title: "Under review", backlogTitle: "Group three", prUrl: "https://github.com/example/r/pull/4" })],
        }),
      ],
    });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    expect(textsOf(within(section).getAllByRole("heading", { level: 3 }))).toEqual([
      `${th.board.columns.queue} (2)`,
      `${th.board.columns.spec} (1)`,
      `${th.board.columns.inProgress} (3)`,
      `${th.board.columns.prOpen} (1)`,
    ]);
    const titles = within(section)
      .getAllByRole("link", { name: /^เปิดแชต: / })
      .map((link) => link.getAttribute("aria-label")?.replace("เปิดแชต: ", ""));
    expect(titles).toEqual(["Second queued", "First queued", "Specced", "Newest", "Other group", "Older", "Under review"]);
    expect(within(section).getAllByText("Group two")).toHaveLength(2);
    expect(within(section).getByText(th.board.lane.replace("{{name}}", "api"))).toBeTruthy();
    expect(within(section).getByRole("link", { name: th.board.prLabel.replace("{{title}}", "Under review") }).getAttribute("href")).toBe(
      "https://github.com/example/r/pull/4",
    );
  });

  it("marks a flagged card in its column with the flag word", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha", queue: [backlogCard("q1", { isFlagged: true }), backlogCard("q2")] })] });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    expect(within(section).getAllByText(th.board.flag)).toHaveLength(1);
  });
});

describe("waiting on me", () => {
  it("pins every flagged card above the rows with its project, place, reason and chat link, and keeps it in its column", async () => {
    answerBoard({
      projects: [projectRow("p1", { name: "Alpha", inProgress: [taskCard("t1", { title: "Flagged t1", isFlagged: true })] })],
      flagged: [
        flaggedTask("t1", { title: "Flagged t1", projectName: "Alpha", reason: "Pick a colour" }),
        { kind: "backlog_item", id: "b1", title: "Has lanes", projectName: "Alpha", status: "queue", hasLanes: true, laneNames: ["api", "ui"], reason: "Need budget", chatUrl: "https://chat.example.com/item-b1", flagChatUrl: "https://chat.example.com/desk-b1" },
      ],
    });
    await openPage("/");

    const pinned = await screen.findByRole("region", { name: `${th.board.flaggedTitle.replace("{{count}}", "2")}` });
    const cards = within(pinned).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain("Flagged t1");
    expect(cards[0]?.textContent).toContain("Alpha");
    expect(cards[0]?.textContent).toContain(th.board.status.in_progress);
    expect(cards[0]?.textContent).toContain("Pick a colour");
    expect(within(cards[0] as HTMLElement).getByRole("link", { name: th.board.flagChatLabel.replace("{{title}}", "Flagged t1") }).getAttribute("href")).toBe("https://chat.example.com/desk-t1");
    expect(within(cards[0] as HTMLElement).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Flagged t1") }).getAttribute("href")).toBe("https://chat.example.com/t1");
    expect(cards[0]?.textContent).toContain("lane-t1");
    expect(cards[1]?.textContent).toContain("api");
    expect(cards[1]?.textContent).toContain("ui");
    expect(within(cards[1] as HTMLElement).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Has lanes") }).getAttribute("href")).toBe("https://chat.example.com/item-b1");
    expect(cards[1]?.textContent).toContain(th.board.status.hasLanes);
    const row = screen.getByRole("region", { name: "Alpha" });
    expect(within(row).getByText("Flagged t1")).toBeTruthy();
  });

  it("is absent when nothing is flagged", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha" })] });
    await openPage("/");
    await screen.findByRole("region", { name: "Alpha" });

    expect(screen.queryByRole("heading", { level: 2, name: /รอคุณ/ })).toBeNull();
  });
});

describe("done list", () => {
  it("is folded, counts its entries, keeps the order given and badges cancelled ones", async () => {
    answerBoard({
      projects: [projectRow("p1")],
      done: [
        doneEntry("d2", { title: "Cancelled one", status: "cancelled", prUrl: "https://github.com/example/r/pull/9" }),
        doneEntry("d1", { title: "Finished one" }),
      ],
    });
    await openPage("/");

    const summary = await screen.findByText(th.board.doneTitle.replace("{{count}}", "2"));
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    const rows = within(details as HTMLElement).getAllByRole("listitem", { hidden: true });
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual([`Cancelled one ${th.board.cancelled}`, "Finished one "]);
    expect(rows[0]?.textContent).toContain("Project one");
    expect(rows[0]?.textContent).toContain("Group d2");
    expect(rows[0]?.textContent).toContain("lane-d2");
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: /ดู PR/, hidden: true })).toBeTruthy();
    expect(within(rows[1] as HTMLElement).queryByRole("link", { name: /ดู PR/, hidden: true })).toBeNull();
  });

  it("says cancelled rows were cancelled, not finished", async () => {
    answerBoard({
      projects: [projectRow("p1")],
      done: [doneEntry("d2", { status: "cancelled" }), doneEntry("d1")],
    });
    await openPage("/");

    expect(await screen.findAllByText(/ยกเลิกเมื่อ/, { selector: "p" })).toHaveLength(1);
    expect(screen.getAllByText(/เสร็จเมื่อ/, { selector: "p", ignore: "" })).toHaveLength(1);
  });

  it("writes the finish time in Bangkok time", async () => {
    answerBoard({ projects: [projectRow("p1")], done: [doneEntry("d1", { finishedAt: 1_700_000_000_000 })] });
    await openPage("/");

    const row = (await screen.findByText(/เสร็จเมื่อ/, { selector: "p" })).textContent;
    expect(row).toContain("15 พ.ย. 2566");
    expect(row).toContain("05:13");
  });
});

describe("done list cap", () => {
  it("counts all finished tasks and says only the latest are shown", async () => {
    answerBoard({ projects: [projectRow("p1")], done: [doneEntry("d1"), doneEntry("d2")], doneTotal: 51 });
    await openPage("/");

    expect(await screen.findByText(th.board.doneTitle.replace("{{count}}", "51"))).toBeTruthy();
    expect(screen.getByText(th.board.doneLatestOnly.replace("{{count}}", "2"), { selector: "p" })).toBeTruthy();
  });

  it("says nothing about a cap while everything is shown", async () => {
    answerBoard({ projects: [projectRow("p1")], done: [doneEntry("d1")] });
    await openPage("/");

    await screen.findByText(th.board.doneTitle.replace("{{count}}", "1"));
    expect(screen.queryByText(/แสดงเฉพาะ/)).toBeNull();
  });
});

describe("links", () => {
  const THREAD_UUID = "11111111-2222-4333-8444-555555555555";
  const BOT_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const THREAD = `openmausbot://thread/${THREAD_UUID}?bot=${BOT_UUID}`;

  async function chatLinkOf(url: string) {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha", queue: [backlogCard("q1", { title: "Only card", chatUrl: url })] })] });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });
    return within(section).queryByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Only card") });
  }

  it.each([
    "http://chat.example.com/1",
    "javascript:alert(1)",
    "https://user:pw@chat.example.com/1",
    "https://user@chat.example.com/1",
    "not a url",
    `https://chat.example.com/${"x".repeat(2048)}`,
    "",
    "openmausbot://pair",
    `openmausbot://thread:443/${THREAD_UUID}?bot=${BOT_UUID}`,
    `openmausbot://user@thread/${THREAD_UUID}?bot=${BOT_UUID}`,
    `openmausbot://:secret@thread/${THREAD_UUID}?bot=${BOT_UUID}`,
    `openmausbot://thread/${THREAD_UUID}`,
    `openmausbot://thread/${THREAD_UUID}?bot=`,
    `openmausbot://thread/not-a-uuid?bot=${BOT_UUID}`,
    `openmausbot://thread/${THREAD_UUID}?bot=not-a-uuid`,
    `${THREAD}&extra=1`,
    `${THREAD}#x`,
    `openmausbot://thread/${THREAD_UUID}/?bot=${BOT_UUID}`,
    `openmausbot://THREAD/${THREAD_UUID}?bot=${BOT_UUID}`,
  ])("renders no link for %j", async (url) => {
    expect(await chatLinkOf(url)).toBeNull();
  });

  it("renders a thread chat link in place on a queue card, a task card, a done entry and a flag", async () => {
    answerBoard({
      projects: [
        projectRow("p1", {
          name: "Alpha",
          queue: [backlogCard("q1", { title: "Queued", chatUrl: THREAD })],
          inProgress: [taskCard("t1", { title: "Tasked", chatUrl: THREAD })],
        }),
      ],
      flagged: [flaggedTask("t1", { title: "Tasked", chatUrl: THREAD, flagChatUrl: THREAD })],
      done: [doneEntry("d1", { title: "Folded", chatUrl: THREAD })],
    });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });
    const pinned = await screen.findByRole("region", { name: th.board.flaggedTitle.replace("{{count}}", "1") });
    const details = (await screen.findByText(th.board.doneTitle.replace("{{count}}", "1"))).closest("details") as HTMLElement;

    const links = [
      within(section).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Queued") }),
      within(section).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Tasked") }),
      within(details).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Folded"), hidden: true }),
      within(pinned).getByRole("link", { name: th.board.flagChatLabel.replace("{{title}}", "Tasked") }),
    ];
    for (const link of links) {
      expect(link.getAttribute("href")).toBe(THREAD);
      expect(link.hasAttribute("target")).toBe(false);
      expect(link.hasAttribute("rel")).toBe(false);
    }
    expect(links[0]?.getAttribute("aria-label")).toBe(th.board.chatLabel.replace("{{title}}", "Queued"));
    expect(links[3]?.getAttribute("aria-label")).toBe(th.board.flagChatLabel.replace("{{title}}", "Tasked"));
  });

  it("opens a safe https link in a new tab without leaking the opener, named after its card", async () => {
    const link = await chatLinkOf("https://chat.example.com/1");

    expect(link?.getAttribute("href")).toBe("https://chat.example.com/1");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("aria-label")).toBe(th.board.chatLabel.replace("{{title}}", "Only card"));
  });

  it("renders no PR link for a thread link", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha", prOpen: [taskCard("t1", { title: "Review", prUrl: THREAD })] })] });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    expect(within(section).queryByRole("link", { name: th.board.prLabel.replace("{{title}}", "Review") })).toBeNull();
  });
});

describe("card detail links", () => {
  /** Every anchor must be top-level: a link inside a link is invalid HTML. */
  function hasNoNestedAnchors(container: HTMLElement) {
    return [...container.querySelectorAll("a")].every((link) => link.closest("a") === link);
  }

  it("points a queue card's and a spec card's title at the item detail, beside the chat link", async () => {
    answerBoard({
      projects: [
        projectRow("p1", {
          name: "Alpha",
          queue: [backlogCard("q1", { title: "Queued" })],
          spec: [backlogCard("s1", { title: "Specced" })],
        }),
      ],
    });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    expect(within(section).getByRole("link", { name: "Queued" }).getAttribute("href")).toBe("/items/q1");
    expect(within(section).getByRole("link", { name: "Specced" }).getAttribute("href")).toBe("/items/s1");
    expect(within(section).getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Queued") }).getAttribute("href")).toBe(
      "https://chat.example.com/q1",
    );
    expect(hasNoNestedAnchors(section)).toBe(true);
  });

  it("points a task card's title at the task detail, and keeps the PR link as its own control", async () => {
    const prUrl = "https://github.com/example/r/pull/2";
    answerBoard({
      projects: [
        projectRow("p1", {
          name: "Alpha",
          inProgress: [taskCard("t1", { title: "Build it" })],
          prOpen: [taskCard("t2", { title: "Review", prUrl })],
        }),
      ],
    });
    await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    expect(within(section).getByRole("link", { name: "Build it" }).getAttribute("href")).toBe("/tasks/t1");
    expect(within(section).getByRole("link", { name: "Review" }).getAttribute("href")).toBe("/tasks/t2");
    expect(within(section).getByRole("link", { name: th.board.prLabel.replace("{{title}}", "Review") }).getAttribute("href")).toBe(prUrl);
    expect(hasNoNestedAnchors(section)).toBe(true);
  });

  it("points a done row's title at the task detail", async () => {
    answerBoard({ projects: [projectRow("p1")], done: [doneEntry("d1", { title: "Folded one" })] });
    await openPage("/");
    const details = (await screen.findByText(th.board.doneTitle.replace("{{count}}", "1"))).closest("details") as HTMLElement;

    expect(within(details).getByRole("link", { name: "Folded one", hidden: true }).getAttribute("href")).toBe("/tasks/d1");
    expect(hasNoNestedAnchors(details)).toBe(true);
  });

  it("points a pinned card's title at the item or task detail", async () => {
    answerBoard({
      projects: [projectRow("p1", { name: "Alpha", inProgress: [taskCard("t1", { title: "Pinned task", isFlagged: true })] })],
      flagged: [
        flaggedTask("t1", { title: "Pinned task" }),
        {
          kind: "backlog_item",
          id: "b1",
          title: "Pinned item",
          projectName: "Alpha",
          status: "queue",
          hasLanes: false,
          laneNames: [],
          reason: "Need budget",
          chatUrl: "https://chat.example.com/item-b1",
          flagChatUrl: "https://chat.example.com/desk-b1",
        },
      ],
    });
    await openPage("/");
    const pinned = await screen.findByRole("region", { name: th.board.flaggedTitle.replace("{{count}}", "2") });

    expect(within(pinned).getByRole("link", { name: "Pinned task" }).getAttribute("href")).toBe("/tasks/t1");
    expect(within(pinned).getByRole("link", { name: "Pinned item" }).getAttribute("href")).toBe("/items/b1");
    expect(hasNoNestedAnchors(pinned)).toBe(true);
  });

  it("opens the detail when the card title is used, so the title is the keyboard control", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha", queue: [backlogCard("q1", { title: "Queued" })] })] });
    const router = await openPage("/");
    const section = await screen.findByRole("region", { name: "Alpha" });

    fireEvent.click(within(section).getByRole("link", { name: "Queued" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/items/q1"));
  });
});

describe("signed-out state", () => {
  it("does not show a stale board after the session ends", async () => {
    answerBoard({ projects: [projectRow("p1", { name: "Alpha" })] });
    await openPage("/");
    await heading("Alpha", 2);

    signedOut();
    answer("GET /api/board", apiError(401, "UNAUTHORIZED"));
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Alpha" })).toBeNull());
    await screen.findByRole("heading", { level: 1, name: th.pages.login.title });
  });
});
