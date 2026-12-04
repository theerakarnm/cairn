// Manages Cairn writer tokens: `bun run writer-token -- issue|bind|revoke ...`.
// Works on the local D1 database. It touches production only when you pass `--remote` yourself.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import {
  bindWriterToken,
  issueWriterToken,
  revokeWriterToken,
  type SqlRunner,
  TokenAdminError,
} from "../src/worker/mcp/token-admin";
import { parseTokenCommand } from "../src/worker/mcp/token-command";

const wranglerOutput = z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())) }));

function d1Runner(target: "local" | "remote"): SqlRunner {
  return async (sql) => {
    const { stdout } = await promisify(execFile)("bunx", ["wrangler", "d1", "execute", "cairn", `--${target}`, "--json", "--command", sql]);
    const [result] = wranglerOutput.parse(JSON.parse(stdout));
    if (!result) throw new Error("wrangler returned no result");
    return result.results;
  };
}

async function main(args: readonly string[]) {
  const { target, command } = parseTokenCommand(args);
  const run = d1Runner(target);

  if (command.action === "issue") {
    const { token, warning } = await issueWriterToken(run, command);
    if (warning) console.error(warning);
    // Printed only now, after the insert succeeded. It is not stored anywhere, so copy it.
    console.log(`Token for ${command.name} (shown once):\n${token}`);
  } else if (command.action === "bind") {
    await bindWriterToken(run, command);
    console.log(`Bound ${command.name} to: ${command.projectSlugs.join(", ")}`);
  } else {
    await revokeWriterToken(run, command);
    console.log(`Revoked ${command.name}`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof TokenAdminError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
