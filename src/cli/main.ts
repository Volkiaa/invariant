import { Command, CommanderError } from "commander";
import { InvariantError } from "../errors";
import { registerCheck } from "./commands/check";
import { registerCompile } from "./commands/compile";
import { registerExportAgents } from "./commands/export-agents";
import { registerInit } from "./commands/init";
import { registerMcp } from "./commands/mcp";
import { registerMine } from "./commands/mine";
import { registerReview } from "./commands/review";
import { registerStatus } from "./commands/status";

declare const __VERSION__: string;

export function buildProgram(): Command {
  const program = new Command()
    .name("invariant")
    .description("Mine, enforce and share your repository's security invariants.")
    .version(typeof __VERSION__ === "string" ? __VERSION__ : "0.0.0-dev")
    .exitOverride();
  for (const register of [
    registerInit,
    registerCheck,
    registerStatus,
    registerCompile,
    registerMine,
    registerReview,
    registerExportAgents,
    registerMcp,
  ]) {
    register(program);
  }
  return program;
}

/** Runs the CLI and returns the exit code: 0 pass, 1 fail, 2 error. */
export async function main(argv: string[]): Promise<number> {
  process.exitCode = undefined;
  try {
    await buildProgram().parseAsync(argv);
  } catch (err) {
    if (err instanceof CommanderError) return err.exitCode === 0 ? 0 : 2;
    if (err instanceof InvariantError) {
      process.stderr.write(`invariant: ${err.message}\n`);
      return err.exitCode;
    }
    process.stderr.write(
      `invariant: unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
    );
    return 2;
  }
  return typeof process.exitCode === "number" ? process.exitCode : 0;
}
