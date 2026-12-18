import { describe, expect, it } from "vitest";
import { pullRequestPayload, pushPayload } from "../test/github";
import { featureOf, parseGithubDelivery } from "./delivery";

const ITEM_ID = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

describe("parsing a GitHub delivery", () => {
  it("reads a push to a lane branch, with the repo in lowercase and a link to the branch", () => {
    const delivery = parseGithubDelivery("push", pushPayload({ ref: "refs/heads/lane/token-settings-api", after: "f".repeat(40) }));

    expect(delivery).toEqual({
      kind: "push",
      repo: { fullName: "example-owner/example-repo", name: "example-repo", url: "https://github.com/Example-Owner/Example-Repo" },
      branch: "lane/token-settings-api",
      feature: "token-settings",
      sha: "f".repeat(40),
      branchUrl: "https://github.com/Example-Owner/Example-Repo/tree/lane/token-settings-api",
      itemIds: [],
    });
  });

  it("reads a pull request from its head branch, with its link, title, and whether it was merged", () => {
    const delivery = parseGithubDelivery("pull_request", pullRequestPayload({ action: "closed", merged: true, branch: "feature/token-settings", number: 12 }));

    expect(delivery).toMatchObject({
      kind: "pull_request",
      action: "closed",
      branch: "feature/token-settings",
      feature: "token-settings",
      prUrl: "https://github.com/Example-Owner/Example-Repo/pull/12",
      title: "Add the example API",
      previousTitle: null,
      merged: true,
    });
  });

  it("keeps the old title of an edited pull request", () => {
    const delivery = parseGithubDelivery("pull_request", pullRequestPayload({ action: "edited", title: "New title", previousTitle: "Old title" }));

    expect(delivery).toMatchObject({ kind: "pull_request", action: "edited", title: "New title", previousTitle: "Old title" });
  });

  it("finds only whole Cairn-Item lines, in the PR body or in any pushed commit message", () => {
    const body = `Adds the API.\n\nCairn-Item: ${ITEM_ID}\nnot Cairn-Item: 0193a1b2-c3d4-7e5f-8a9b-000000000000`;
    const fromPr = parseGithubDelivery("pull_request", pullRequestPayload({ body }));
    const fromPush = parseGithubDelivery("push", pushPayload({ messages: ["First", `Second\n\nCairn-Item: ${ITEM_ID}  `, `Cairn-Item: ${ITEM_ID}`] }));
    const inline = parseGithubDelivery("push", pushPayload({ messages: [`See Cairn-Item: ${ITEM_ID} later`] }));

    expect(fromPr).toMatchObject({ itemIds: [ITEM_ID] });
    expect(fromPush).toMatchObject({ itemIds: [ITEM_ID] });
    expect(inline).toMatchObject({ itemIds: [] });
  });

  it("answers ping as ping and any other event as ignored", () => {
    expect(parseGithubDelivery("ping", { zen: "Keep it logically awesome." })).toEqual({ kind: "ping" });
    expect(parseGithubDelivery("issues", { action: "opened" })).toEqual({ kind: "ignored", reason: "event_not_handled" });
    expect(parseGithubDelivery(undefined, {})).toEqual({ kind: "ignored", reason: "event_not_handled" });
  });

  it("ignores tags, deleted branches, protected branches and branches that are not tracked", () => {
    const reasonOf = (payload: ReturnType<typeof pushPayload>) => parseGithubDelivery("push", payload);

    expect(reasonOf(pushPayload({ ref: "refs/tags/v1.0.0" }))).toEqual({ kind: "ignored", reason: "not_a_branch" });
    expect(reasonOf(pushPayload({ deleted: true, after: "0".repeat(40) }))).toEqual({ kind: "ignored", reason: "branch_deleted" });
    expect(reasonOf(pushPayload({ after: "0".repeat(40) }))).toEqual({ kind: "ignored", reason: "branch_deleted" });
    for (const branch of ["develop", "dev", "main", "master", "staging"]) {
      expect(reasonOf(pushPayload({ ref: `refs/heads/${branch}` }))).toEqual({ kind: "ignored", reason: "protected_branch" });
    }
    for (const branch of ["hotfix/thing", "lane/", "renovate/zod-4.x", "lanes/thing"]) {
      expect(reasonOf(pushPayload({ ref: `refs/heads/${branch}` }))).toEqual({ kind: "ignored", reason: "branch_not_tracked" });
    }
  });

  it("ignores pull request actions it does not handle and pull requests from a fork", () => {
    expect(parseGithubDelivery("pull_request", pullRequestPayload({ action: "labeled" }))).toEqual({ kind: "ignored", reason: "action_not_handled" });
    expect(parseGithubDelivery("pull_request", pullRequestPayload({ headRepo: "someone-else/example-repo" }))).toEqual({
      kind: "ignored",
      reason: "from_fork",
    });
    expect(parseGithubDelivery("pull_request", pullRequestPayload({ headRepo: null }))).toEqual({ kind: "ignored", reason: "from_fork" });
    expect(parseGithubDelivery("pull_request", pullRequestPayload({ branch: "main" }))).toEqual({ kind: "ignored", reason: "protected_branch" });
  });

  it("calls a handled event with a payload of the wrong shape invalid", () => {
    expect(parseGithubDelivery("push", { ref: "refs/heads/lane/x" })).toEqual({ kind: "invalid" });
    expect(parseGithubDelivery("pull_request", { action: "opened", pull_request: {} })).toEqual({ kind: "invalid" });
    expect(parseGithubDelivery("push", "not an object")).toEqual({ kind: "invalid" });
  });
});

describe("the feature of a branch", () => {
  it("drops the prefix, and for a lane branch also its last -<lane> part", () => {
    expect(featureOf("lane/token-settings-api")).toBe("token-settings");
    expect(featureOf("lane/token-settings-ui")).toBe("token-settings");
    expect(featureOf("feature/token-settings")).toBe("token-settings");
    expect(featureOf("feat/token-settings")).toBe("token-settings");
    expect(featureOf("fix/login-loop")).toBe("login-loop");
    expect(featureOf("chore/bump-deps")).toBe("bump-deps");
    expect(featureOf("lane/solo")).toBe("solo");
  });
});
