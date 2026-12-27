import { TokenAdminError } from "./token-admin";

export const USAGE = `Usage:
  bun run writer-token -- issue <name> <front_desk|ba|coordinator|engineer> [project-slug ...] [--local|--remote]
  bun run writer-token -- bind <name> <project-slug> [project-slug ...] [--local|--remote]
  bun run writer-token -- revoke <name> [--local|--remote]
The local database is the default. --remote writes to production.`;

export type TokenCommand =
  | { action: "issue"; name: string; role: string; projectSlugs: string[] }
  | { action: "bind"; name: string; projectSlugs: string[] }
  | { action: "revoke"; name: string };

/** Reads the command line once, so a mistyped flag can never reach a database call. */
export function parseTokenCommand(argv: readonly string[]): { target: "local" | "remote"; command: TokenCommand } {
  const flags = argv.filter((arg) => arg.startsWith("-"));
  const positionals = argv.filter((arg) => !arg.startsWith("-"));
  const unknown = flags.find((flag) => flag !== "--local" && flag !== "--remote");
  if (unknown) throw new TokenAdminError(`Unknown option "${unknown}".\n${USAGE}`);
  if (flags.includes("--local") && flags.includes("--remote")) throw new TokenAdminError(`Give --local or --remote, not both.\n${USAGE}`);
  const target = flags.includes("--remote") ? "remote" : "local";

  const [action, name, ...rest] = positionals;
  if (!name) throw new TokenAdminError(USAGE);
  if (action === "issue") {
    const [role, ...projectSlugs] = rest;
    if (!role) throw new TokenAdminError(USAGE);
    return { target, command: { action, name, role, projectSlugs } };
  }
  if (action === "bind") return { target, command: { action, name, projectSlugs: rest } };
  if (action === "revoke" && rest.length === 0) return { target, command: { action, name } };
  throw new TokenAdminError(USAGE);
}
