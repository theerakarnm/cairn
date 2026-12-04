import { eq, sql } from "drizzle-orm";
import { notifications } from "../../client/i18n/th.json";
import { ownerEmail } from "../auth/owner";
import type { Db } from "../db/client";
import { deleteOwnPushSubscription } from "../db/push-subscriptions";
import { pushSubscriptions, user } from "../db/schema";
import { logError } from "../log";
import { type PushTarget, sendPush } from "./send-push";
import { type Vapid, vapidFrom } from "./vapid";

const MAX_BODY_CODE_POINTS = 200;

type Warn = (detail: string, status?: number) => void;

/** Subscriptions of whoever holds the owner's email now; a previous owner's rows never match. */
function ownerSubscriptions(db: Db, email: string) {
  return db
    .select({ userId: pushSubscriptions.userId, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(pushSubscriptions)
    .innerJoin(user, eq(user.id, pushSubscriptions.userId))
    .where(sql`lower(${user.email}) = ${email}`);
}

/**
 * Tells the owner's devices that a card is waiting on them. It never rejects: the flag is already saved,
 * so a failed push is logged and dropped, and a retry could send the same notice twice.
 */
export async function notifyFlagRaised(env: Env, db: Db, requestId: string, { title, reason }: { title: string; reason: string }) {
  const warn: Warn = (detail, status = 500) =>
    logError({ level: "warn", requestId, code: "PUSH_FAILED", route: "/api/mcp", method: "POST", status, detail });
  try {
    const vapid = vapidFrom(env);
    if (!vapid) return warn("flag push skipped: VAPID settings are missing");
    const payload = JSON.stringify({
      title: notifications.flagTitle.replace("{{title}}", title),
      body: Array.from(reason).slice(0, MAX_BODY_CODE_POINTS).join(""),
      url: "/",
    });
    const targets = await ownerSubscriptions(db, ownerEmail(env));
    await Promise.all(targets.map((target) => deliver(db, target, payload, vapid, warn)));
  } catch {
    warn("flag push failed: could not prepare the send");
  }
}

/** One device: its failure is logged here so the other devices still get their push. */
async function deliver(db: Db, target: PushTarget & { userId: string }, payload: string, vapid: Vapid, warn: Warn) {
  try {
    const { status } = await sendPush(target, payload, vapid);
    if (status >= 200 && status < 300) return;
    // The push service says this device is gone for good.
    if (status === 404 || status === 410) await deleteOwnPushSubscription(db, target.userId, target.endpoint);
    else warn("flag push refused by the push service", status);
  } catch {
    warn("flag push failed: network error, timeout or database error");
  }
}
