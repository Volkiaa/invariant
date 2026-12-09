import type { Command } from "commander";
import { exportAgents } from "../../agents-export";

export interface ExportAgentsOptions {
  target: string;
}

export function registerExportAgents(program: Command): void {
  program
    .command("export-agents")
    .description("Write the invariants into AGENTS.md or another agent file")
    .option("--target <file>", "the file to write", "AGENTS.md")
    .action(async (opts: ExportAgentsOptions) => {
      process.exitCode = await runExportAgentsCommand(process.cwd(), opts);
    });
}

export async function runExportAgentsCommand(root: string, opts: ExportAgentsOptions): Promise<number> {
  exportAgents(root, opts.target);
  process.stdout.write(`wrote ${opts.target}\n`);
  return 0;
}
