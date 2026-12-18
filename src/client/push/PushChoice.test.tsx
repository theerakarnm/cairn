import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, lastJsonSentTo, requestsTo } from "../test/fake-api";
import { ENDPOINT, fakeBrowser, KEYS, PUBLIC_KEY, removeFakeBrowser } from "../test/fake-browser";
import { openPage } from "../test/render-app";

afterEach(() => {
  removeFakeBrowser();
  vi.restoreAllMocks();
});

function answerPush() {
  answer("GET /api/push/public-key", { publicKey: PUBLIC_KEY });
  answer("POST /api/push/subscribe", new Response(null, { status: 204 }));
  answer("DELETE /api/push/subscribe", new Response(null, { status: 204 }));
}

const control = (name: string) => screen.findByRole("button", { name });

describe("push control in the header", () => {
  it("turns notifications on by posting this device's subscription", async () => {
    answerPush();
    fakeBrowser({ permission: "granted" });
    await openPage("/");

    fireEvent.click(await control(th.header.pushOff));

    expect(await lastJsonSentTo("POST /api/push/subscribe")).toEqual({ endpoint: ENDPOINT, keys: KEYS });
    expect(await control(th.header.pushOn)).toBeTruthy();
  });

  it("turns notifications off by deleting the subscription", async () => {
    answerPush();
    fakeBrowser({ permission: "granted", subscribed: true });
    await openPage("/");
    fireEvent.click(await control(th.header.pushOn));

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

    fireEvent.click(await control(th.header.pushOff));
    fireEvent.click(await control(th.header.pushOn));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requestsTo("DELETE /api/push/subscribe")).toHaveLength(0);
    expect(screen.getByRole("button", { name: th.header.pushOn })).toBeTruthy();
    release();
  });

  it("shows the reason instead of a control on a device that cannot get push", async () => {
    answerPush();
    fakeBrowser();
    Reflect.deleteProperty(window, "PushManager");
    await openPage("/");

    expect(await screen.findByText(th.header.pushUnsupported)).toBeTruthy();
    expect(screen.queryByRole("button", { name: th.header.pushOff })).toBeNull();
  });

  it("explains the home screen on an iPhone in Safari", async () => {
    answerPush();
    fakeBrowser();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1");
    await openPage("/");

    expect(await screen.findByText(th.header.pushNeedsHomeScreen)).toBeTruthy();
    expect(screen.queryByRole("button", { name: th.header.pushOff })).toBeNull();
  });

  it("shows the reason when notifications are blocked", async () => {
    answerPush();
    fakeBrowser({ permission: "denied" });
    await openPage("/");

    expect(await screen.findByText(th.header.pushDenied)).toBeTruthy();
    expect(screen.queryByRole("button", { name: th.header.pushOff })).toBeNull();
  });

  it("shows an error when turning on fails", async () => {
    answerPush();
    answer("POST /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    fakeBrowser({ permission: "granted" });
    await openPage("/");

    fireEvent.click(await control(th.header.pushOff));

    const error = await screen.findByText(th.header.pushTurnOnFailed);
    expect(error.closest("[role=alert]")).toBeTruthy();
    expect(error.closest("header")).toBeNull();
  });

  it("shows an error when turning off fails", async () => {
    answerPush();
    answer("DELETE /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    fakeBrowser({ permission: "granted", subscribed: true });
    await openPage("/");
    fireEvent.click(await control(th.header.pushOn));

    expect(await screen.findByText(th.header.pushTurnOffFailed)).toBeTruthy();
  });
});
