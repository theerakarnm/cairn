import { vi } from "vitest";

export const PUBLIC_KEY = "BNuNFWFtkL1UWRGtGpfZxskSqWn4qYEQepegdeQATWVt-zSoxOL_iDvoP-lgaOj5a21CGwTQeU5FAsi7HUGDhWM";
export const ENDPOINT = "https://push.example/send/abc";
export const KEYS = { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) };

/** A browser with Notification, PushManager and a service worker, all faked. */
export function fakeBrowser({ permission = "default", asked = "granted", subscribed = false } = {}) {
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

/** Undoes fakeBrowser; call it after each test. */
export function removeFakeBrowser() {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
}
