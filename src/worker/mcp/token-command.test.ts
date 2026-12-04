import { describe, expect, it } from "vitest";
import { TokenAdminError } from "./token-admin";
import { parseTokenCommand } from "./token-command";

describe("parseTokenCommand", () => {
  it("defaults to the local database", () => {
    expect(parseTokenCommand(["revoke", "example-bot"])).toEqual({ target: "local", command: { action: "revoke", name: "example-bot" } });
  });

  it.each([
    [["--local", "issue", "example-bot", "ba"], "local"],
    [["issue", "example-bot", "ba", "--remote"], "remote"],
  ])("reads the target flag %j anywhere without taking it as a positional", (argv, target) => {
    expect(parseTokenCommand(argv)).toEqual({ target, command: { action: "issue", name: "example-bot", role: "ba", projectSlugs: [] } });
  });

  it("parses issue and bind with project slugs", () => {
    expect(parseTokenCommand(["issue", "example-bot", "coordinator", "one", "two"]).command).toEqual({
      action: "issue",
      name: "example-bot",
      role: "coordinator",
      projectSlugs: ["one", "two"],
    });
    expect(parseTokenCommand(["bind", "example-bot", "one"]).command).toEqual({ action: "bind", name: "example-bot", projectSlugs: ["one"] });
  });

  it.each([
    ["both targets", ["revoke", "example-bot", "--local", "--remote"]],
    ["an unknown flag", ["revoke", "example-bot", "--remot"]],
    ["a short flag", ["issue", "example-bot", "ba", "-r"]],
    ["an extra argument to revoke", ["revoke", "example-bot", "other"]],
    ["no name", ["revoke"]],
    ["no role for issue", ["issue", "example-bot"]],
    ["an unknown command", ["rename", "example-bot"]],
  ])("refuses %s with the usage", (_label, argv) => {
    expect(() => parseTokenCommand(argv)).toThrow(TokenAdminError);
    expect(() => parseTokenCommand(argv)).toThrow("Usage:");
  });
});
