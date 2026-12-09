import type { Command } from "commander";
import { notImplemented } from "../../errors";

export interface CheckOptions {
  json?: boolean;
  updateBaseline?: string[];
  changed?: boolean;
}

export function registerCheck(program: Command): void {
  program
    .command("check")
    .description("Check the invariants against the repository")
    .option("--json", "print the result as JSON")
    .option("--update-baseline <ids...>", "write the current violations of these invariants to the baseline")
    .option("--changed", "scan only the files that differ from HEAD (partial scan)")
    .action(async (opts: CheckOptions) => {
      process.exitCode = await runCheckCommand(process.cwd(), opts);
    });
}

export async function runCheckCommand(_root: string, _opts: CheckOptions): Promise<number> {
  throw notImplemented("check");
}
