import { Hono } from "hono";
import { z } from "zod";
import { createDb } from "../db/client";
import { applyGithubDelivery } from "../db/github-deliveries";
import { ApiError, ConfigError } from "../errors";
import { parseGithubDelivery } from "../github/delivery";
import { hasValidSignature } from "../github/signature";
import { logGithubDelivery } from "../log";
import type { AppEnv } from "../types";

const deliveryId = z.string().trim().min(1).max(128);
/** GitHub sends at most 25 MB, so a delivery that says it is larger is refused before its body is read. */
const MAX_BODY_BYTES = 25 * 1024 * 1024;

function parseJson(body: ArrayBuffer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new ApiError("VALIDATION_ERROR", "The body is not JSON");
  }
}

/** GitHub's webhook. Nothing is read from the body until its signature checks out. */
export const githubRoutes = new Hono<AppEnv>().post("/webhook", async (c) => {
  const secret = c.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) throw new ConfigError("GITHUB_WEBHOOK_SECRET is not set");
  if (Number(c.req.header("Content-Length")) > MAX_BODY_BYTES) throw new ApiError("PAYLOAD_TOO_LARGE", "The body is over 25 MB");
  const body = await c.req.arrayBuffer();
  if (!(await hasValidSignature(secret, body, c.req.header("X-Hub-Signature-256")))) throw new ApiError("UNAUTHORIZED", "Invalid signature");

  const delivery = parseGithubDelivery(c.req.header("X-GitHub-Event"), parseJson(body));
  if (delivery.kind === "ping") return c.json({ outcome: "pong" });
  if (delivery.kind === "ignored") return c.body(null, 204);
  if (delivery.kind === "invalid") throw new ApiError("VALIDATION_ERROR", "The payload does not match the event");
  const id = deliveryId.safeParse(c.req.header("X-GitHub-Delivery"));
  if (!id.success) throw new ApiError("VALIDATION_ERROR", "X-GitHub-Delivery is missing");

  const result = await applyGithubDelivery(createDb(c.env.DB), { deliveryId: id.data, event: delivery, now: Date.now() });
  const requestId = c.get("requestId");
  if (result.outcome === "no_project") {
    logGithubDelivery({ requestId, deliveryId: id.data, outcome: "no_project", repo: delivery.repo.fullName });
    // Accepted, so GitHub does not mark the hook as failing for a repo the owner has not linked yet.
    return c.json({ outcome: "no_project" }, 202);
  }
  logGithubDelivery({ requestId, deliveryId: id.data, ...result });
  return c.json(result);
});
