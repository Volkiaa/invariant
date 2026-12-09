import type { Command } from "commander";
import { notImplemented } from "../../errors";

export interface StatusOptions {
  json?: boolean;
}

export function registerStatus(program: Command): void {
  program
    .command("status")
    .description("Show each invariant, its support and its baseline")
    .option("--json", "print the result as JSON")
    .action(async (opts: StatusOptions) => {
      process.exitCode = await runStatusCommand(process.cwd(), opts);
    });
}

export async function runStatusCommand(_root: string, _opts: StatusOptions): Promise<number> {
  throw notImplemented("status");
}
