import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, apiError, lastJsonSentTo, requestsTo } from "../test/fake-api";
import { stubSystemPrefersDark } from "../theme/test-utils";
import { useBrowserPush } from "./use-browser-push";

const PUBLIC_KEY = "BNuNFWFtkL1UWRGtGpfZxskSqWn4qYEQepegdeQATWVt-zSoxOL_iDvoP-lgaOj5a21CGwTQeU5FAsi7HUGDhWM";
const ENDPOINT = "https://push.example/send/abc";
const KEYS = { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) };

/** A browser with Notification, PushManager and a service worker, all faked. */
function fakeBrowser({ permission = "default", asked = "granted", subscribed = false } = {}) {
  let subscription: object | null = subscribed ? makeSubscription() : null;
  function makeSubscription() {
    return {
      endpoint: ENDPOINT,
      toJSON: () => ({ endpoint: ENDPOINT, keys: KEYS }),
      unsubscribe: vi.fn(async () => {
        subscription = null;
        return true;
      }),
    };
  }
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(
      async (_options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => (subscription = makeSubscription()),
    ),
  };
  const registration = { pushManager };
  const notification = {
    permission,
    requestPermission: vi.fn(async () => {
      notification.permission = asked;
      return asked;
    }),
  };
  vi.stubGlobal("Notification", notification);
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
  return { pushManager, notification, getSubscription: () => subscription };
}

function renderPush(onFailed = vi.fn()) {
  // jsdom has no matchMedia, which the install check reads.
  stubSystemPrefersDark(false);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { onFailed, ...renderHook(() => useBrowserPush(onFailed), { wrapper }) };
}

beforeEach(() => {
  answer("GET /api/push/public-key", { publicKey: PUBLIC_KEY });
  answer("POST /api/push/subscribe", new Response(null, { status: 204 }));
  answer("DELETE /api/push/subscribe", new Response(null, { status: 204 }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("useBrowserPush", () => {
  it("is on when this device already has a subscription", async () => {
    fakeBrowser({ permission: "granted", subscribed: true });

    const { result } = renderPush();

    await waitFor(() => expect(result.current.on).toBe(true));
  });

  it("asks permission, subscribes with the server's public key and registers the device", async () => {
    const browser = fakeBrowser();
    const { result } = renderPush();

    act(() => result.current.turn(true));

    expect(await lastJsonSentTo("POST /api/push/subscribe")).toEqual({ endpoint: ENDPOINT, keys: KEYS });
    expect(browser.notification.requestPermission).toHaveBeenCalledOnce();
    const options = browser.pushManager.subscribe.mock.calls[0]?.[0];
    expect(options?.userVisibleOnly).toBe(true);
    expect(options?.applicationServerKey).toHaveLength(65);
    await waitFor(() => expect(result.current.on).toBe(true));
  });

  it("does not ask again when permission was already granted", async () => {
    const browser = fakeBrowser({ permission: "granted" });
    const { result } = renderPush();

    act(() => result.current.turn(true));

    await lastJsonSentTo("POST /api/push/subscribe");
    expect(browser.notification.requestPermission).not.toHaveBeenCalled();
  });

  it("stays off without reporting a failure when the user denies permission", async () => {
    const browser = fakeBrowser({ asked: "denied" });
    const { result, onFailed } = renderPush();

    act(() => result.current.turn(true));

    await waitFor(() => expect(result.current.denied).toBe(true));
    expect(result.current.on).toBe(false);
    expect(onFailed).not.toHaveBeenCalled();
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
    expect(requestsTo("POST /api/push/subscribe")).toHaveLength(0);
  });

  it("reports the failure and drops the browser subscription when the server refuses", async () => {
    const browser = fakeBrowser();
    answer("POST /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    const { result, onFailed } = renderPush();

    act(() => result.current.turn(true));

    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(true));
    expect(result.current.on).toBe(false);
    expect(browser.getSubscription()).toBeNull();
  });

  it("removes this device's subscription when turned off", async () => {
    const browser = fakeBrowser({ permission: "granted", subscribed: true });
    const { result } = renderPush();
    await waitFor(() => expect(result.current.on).toBe(true));

    act(() => result.current.turn(false));

    expect(await lastJsonSentTo("DELETE /api/push/subscribe")).toEqual({ endpoint: ENDPOINT });
    await waitFor(() => expect(browser.getSubscription()).toBeNull());
    expect(result.current.on).toBe(false);
  });

  it("stays on and reports the failure when removing fails", async () => {
    fakeBrowser({ permission: "granted", subscribed: true });
    answer("DELETE /api/push/subscribe", apiError(500, "INTERNAL_ERROR"));
    const { result, onFailed } = renderPush();
    await waitFor(() => expect(result.current.on).toBe(true));

    act(() => result.current.turn(false));

    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(false));
    expect(result.current.on).toBe(true);
  });

  it("needs the home screen on an iPhone in Safari", () => {
    fakeBrowser();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1",
    );

    const { result } = renderPush();

    expect(result.current.support).toBe("needsHomeScreen");
  });

  it("is unsupported in a browser without PushManager", () => {
    fakeBrowser();
    Reflect.deleteProperty(window, "PushManager");

    const { result } = renderPush();

    expect(result.current.support).toBe("unsupported");
  });
});
