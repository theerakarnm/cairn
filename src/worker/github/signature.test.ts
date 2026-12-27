import { describe, expect, it } from "vitest";
import { mockWebhookSecret, signGithubBody } from "../test/github";
import { hasValidSignature } from "./signature";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("GitHub webhook signature", () => {
  it("accepts the example signature from GitHub's webhook docs", async () => {
    const header = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

    expect(await hasValidSignature("It's a Secret to Everybody", bytes("Hello, World!"), header)).toBe(true);
  });

  it("accepts a body signed with the same secret, whatever the hex case", async () => {
    const body = '{"zen":"Keep it logically awesome."}';
    const header = await signGithubBody(body);

    expect(await hasValidSignature(mockWebhookSecret, bytes(body), header)).toBe(true);
    expect(await hasValidSignature(mockWebhookSecret, bytes(body), header.toUpperCase().replace("SHA256=", "sha256="))).toBe(true);
  });

  it("refuses another secret, a changed body, a missing header and a malformed header", async () => {
    const body = '{"zen":"Keep it logically awesome."}';
    const header = await signGithubBody(body);

    expect(await hasValidSignature("dummy_other_secret", bytes(body), header)).toBe(false);
    expect(await hasValidSignature(mockWebhookSecret, bytes(`${body} `), header)).toBe(false);
    expect(await hasValidSignature(mockWebhookSecret, bytes(body), undefined)).toBe(false);
    expect(await hasValidSignature(mockWebhookSecret, bytes(body), header.slice("sha256=".length))).toBe(false);
    expect(await hasValidSignature(mockWebhookSecret, bytes(body), `${header.slice(0, -2)}zz`)).toBe(false);
    expect(await hasValidSignature(mockWebhookSecret, bytes(body), header.slice(0, -2))).toBe(false);
  });
});
