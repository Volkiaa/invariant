import type { Command } from "commander";
import { notImplemented } from "../../errors";

export interface MineOptions {
  json?: boolean;
  facts?: boolean;
  dryRun?: boolean;
}

export function registerMine(program: Command): void {
  program
    .command("mine")
    .description("Propose candidate invariants from the code")
    .option("--json", "print the report as JSON")
    .option("--facts", "print the fact index and call no LLM")
    .option("--dry-run", "print the LLM request payload and send nothing")
    .action(async (opts: MineOptions) => {
      process.exitCode = await runMineCommand(process.cwd(), opts);
    });
}

export async function runMineCommand(_root: string, _opts: MineOptions): Promise<number> {
  throw notImplemented("mine");
}
