import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answerItemDetail, itemDetail } from "../test/card";
import { answer, apiError, signedOut } from "../test/fake-api";
import { openPage } from "../test/render-app";

const THREAD_UUID = "11111111-2222-4333-8444-555555555555";
const BOT_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const THREAD = `openmausbot://thread/${THREAD_UUID}?bot=${BOT_UUID}`;

describe("item detail page", () => {
  it("shows a queue card's title, project, status, empty-spec line, chat link and back link", async () => {
    answerItemDetail(itemDetail("i1", { title: "Queued idea" }));
    const router = await openPage("/items/i1");

    expect(await screen.findByRole("heading", { level: 1, name: "Queued idea" })).toBeTruthy();
    expect(screen.getByText(th.card.project.replace("{{name}}", "Project one"))).toBeTruthy();
    expect(screen.getByText(th.card.status.replace("{{status}}", th.board.status.queue))).toBeTruthy();
    expect(screen.getByText(th.card.noSpec)).toBeTruthy();
    expect(screen.getByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Queued idea") }).getAttribute("href")).toBe(
      "https://chat.example.com/i1",
    );
    expect(screen.getByRole("link", { name: th.card.back }).getAttribute("href")).toBe("/");
    expect(router.state.location.pathname).toBe("/items/i1");
  });

  it("shows the whole spec as plain text, preserving line breaks, and the times in Thailand time", async () => {
    const spec = 'Use <b>bold</b> and still see a\nline break';
    answerItemDetail(itemDetail("i1", { title: "Specced idea", column: "spec", spec }));
    await openPage("/items/i1");

    const body = await screen.findByText((_, element) => element?.textContent === spec);
    expect(body.tagName).toBe("P");
    expect(body.className).toContain("whitespace-pre-wrap");
    expect(body.querySelector("b")).toBeNull();
    const created = screen.getByText(/สร้างเมื่อ/);
    expect(created.textContent).toContain("15 พ.ย. 2566");
    expect(created.textContent).toContain("05:13");
    expect(screen.getByText(/ย้ายเมื่อ/)).toBeTruthy();
  });

  it("names every lane an item has", async () => {
    answerItemDetail(itemDetail("i1", { laneNames: ["api", "ui"] }));
    await openPage("/items/i1");

    expect(await screen.findByText(th.card.lanes.replace("{{names}}", "api, ui"))).toBeTruthy();
  });

  it("shows a flag's reason and its chat link", async () => {
    answerItemDetail(itemDetail("i1", { title: "Needs a colour", flag: { reason: "Pick a colour", chatUrl: "https://chat.example.com/desk/1" } }));
    await openPage("/items/i1");

    expect(await screen.findByText(th.board.reason.replace("{{reason}}", "Pick a colour"))).toBeTruthy();
    expect(screen.getByRole("link", { name: th.board.flagChatLabel.replace("{{title}}", "Needs a colour") }).getAttribute("href")).toBe(
      "https://chat.example.com/desk/1",
    );
  });

  it("keeps a thread chat link in place", async () => {
    answerItemDetail(itemDetail("i1", { title: "Threaded", chatUrl: THREAD }));
    await openPage("/items/i1");

    const link = await screen.findByRole("link", { name: th.board.chatLabel.replace("{{title}}", "Threaded") });
    expect(link.getAttribute("href")).toBe(THREAD);
    expect(link.hasAttribute("target")).toBe(false);
  });

  it("opens an https chat link in a new tab without leaking the opener", async () => {
    answerItemDetail(itemDetail("i1", { title: "External", chatUrl: "https://chat.example.com/1" }));
    await openPage("/items/i1");

    const link = await screen.findByRole("link", { name: th.board.chatLabel.replace("{{title}}", "External") });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows the not-found page for an unknown id and keeps the address", async () => {
    answer("GET /api/items/:id", apiError(404, "NOT_FOUND"));
    const router = await openPage("/items/missing");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.notFound.title })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/items/missing");
  });

  it("goes to Login when the detail answers 401, not to the not-found page", async () => {
    answer("GET /api/items/:id", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    const router = await openPage("/items/i1");

    await screen.findByRole("heading", { level: 1, name: th.pages.login.title });
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByRole("heading", { level: 1, name: th.pages.notFound.title })).toBeNull();
  });

  it("shows another error with a retry, then the card", async () => {
    answer("GET /api/items/:id", apiError(429, "RATE_LIMITED"));
    await openPage("/items/i1");
    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(alert.textContent).toContain(th.errors.api.RATE_LIMITED);

    answerItemDetail(itemDetail("i1", { title: "Back again" }));
    fireEvent.click(screen.getByRole("button", { name: th.board.retry }));

    expect(await screen.findByRole("heading", { level: 1, name: "Back again" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
