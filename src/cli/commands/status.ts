import type { Command } from "commander";
import { runStatus } from "../../checker";
import { formatGuard } from "../../guard";
import type { StatusResult } from "../../types";
import { printJson } from "../output";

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

export async function runStatusCommand(root: string, opts: StatusOptions): Promise<number> {
  const result = await runStatus(root);
  if (opts.json) printJson(result);
  else process.stdout.write(formatStatus(result));
  return 0;
}

function formatStatus(result: StatusResult): string {
  const lines: string[] = [];
  for (const invariant of result.invariants) {
    lines.push(
      `${invariant.id} [${invariant.severity}] ${invariant.status} ${invariant.holding}/${invariant.targets} ${invariant.description}${invariant.guard === undefined ? "" : ` (guard: ${formatGuard(invariant.guard)})`}`,
    );
    for (const entry of invariant.baseline) {
      lines.push(`  baseline ${entry.file}:${entry.line} ${entry.fingerprint}`);
    }
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}
