import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import th from "../i18n/th.json";
import { answerBoard } from "../test/board";
import { answer, apiError, lastJsonSentTo, requestsTo } from "../test/fake-api";
import { ENDPOINT, fakeBrowser, KEYS, PUBLIC_KEY, removeFakeBrowser } from "../test/fake-browser";
import { openPage } from "../test/render-app";

afterEach(() => {
  removeFakeBrowser();
  vi.restoreAllMocks();
});

function answerPush() {
  answerBoard({});
  answer("GET /api/push/public-key", { publicKey: PUBLIC_KEY });
  answer("POST /api/push/subscribe", new Response(null, { status: 204 }));
  answer("DELETE /api/push/subscribe", new Response(null, { status: 204 }));
}

const choice = (name: string) => screen.findByRole("radio", { name });

describe("push choice on the board page", () => {
  it("turns notifications on by posting this device's subscription", async () => {
    answerPush();
    fakeBrowser({ permission: "granted" });
    await openPage("/");

    fireEvent.click(await choice(th.board.pushOn));

    expect(await lastJsonSentTo("POST /api/push/subscribe")).toEqual({ endpoint: ENDPOINT, keys: KEYS });
    await waitFor(() => expect((screen.getByRole("radio", { name: th.board.pushOn }) as HTMLInputElement).checked).toBe(true));
  });

  it("turns notifications off by deleting the subscription", async () => {
    answerPush();
    fakeBrowser({ permission: "granted", subscribed: true });
    await openPage("/");
    await waitFor(async () => expect(((await choice(th.board.pushOn)) as HTMLInputElement).checked).toBe(true));

    fireEvent.click(screen.getByRole("radio", { name: th.board.pushOff }));

    expect(await lastJsonSentTo("DELETE /api/push/subscribe")).toEqual({ endpoint: ENDPOINT });
  });

  it("ignores a new choice while a change is still running", async () => {
    answerPush();
    let release = () => {};
    const serverAnswers = new Promise<void>((resolve) => {
      release = resolve;
    });
    answer("POST /api/push/subscribe", async () => {
      await serverAnswers;
      return new Response(null, { status: 204 });
    });
    fakeBrowser({ permission: "granted" });
    await openPage("/");

    fireEvent.click(await choice(th.board.pushOn));
    await waitFor(() => expect((screen.getByRole("radio", { name: th.board.pushOn }) as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByRole("radio", { name: th.board.pushOff }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requestsTo("DELETE /api/push/subscribe")).toHaveLength(0);
    expect((screen.getByRole("radio", { name: th.board.pushOn }) as HTMLInputElement).checked).toBe(true);
    release();
  });

  it("shows the reason instead of a control on a device that cannot get push", async () => {
    answerPush();
    fakeBrowser();
    Reflect.deleteProperty(window, "PushManager");
    await openPage("/");

    expect(await screen.findByText(th.board.pushUnsupported)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: th.board.pushOn })).toBeNull();
  });

  it("explains the home screen on an iPhone in Safari", async () => {
    answerPush();
    fakeBrowser();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1");
    await openPage("/");

    expect(await screen.findByText(th.board.pushNeedsHomeScreen)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: th.board.pushOn })).toBeNull();
  });

  it("shows the reason when notifications are blocked", async () => {
    answerPush();
    fakeBrowser({ permission: "denied" });
    await openPage("/");

    expect(await screen.findByText(th.board.pushDenied)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: th.board.pushOn })).toBeNull();
  });

  it("shows an error when turning on fails", async () => {
    answerPush();
    answer("POST /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    fakeBrowser({ permission: "granted" });
    await openPage("/");

    fireEvent.click(await choice(th.board.pushOn));

    const error = await screen.findByText(th.board.pushTurnOnFailed);
    expect(error.closest("[role=alert]")).toBeTruthy();
    expect(error.closest("header")).toBeNull();
  });

  it("shows an error when turning off fails", async () => {
    answerPush();
    answer("DELETE /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    fakeBrowser({ permission: "granted", subscribed: true });
    await openPage("/");
    await waitFor(async () => expect(((await choice(th.board.pushOn)) as HTMLInputElement).checked).toBe(true));

    fireEvent.click(screen.getByRole("radio", { name: th.board.pushOff }));

    expect(await screen.findByText(th.board.pushTurnOffFailed)).toBeTruthy();
  });
});
