import type { Command } from "commander";
import { notImplemented } from "../../errors";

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

export async function runExportAgentsCommand(_root: string, _opts: ExportAgentsOptions): Promise<number> {
  throw notImplemented("export-agents");
}
