import type { Command } from "commander";
import { buildFactIndex, formatFactIndex } from "../../facts";
import { mine, mineRequest } from "../../miner";
import type { MiningReport } from "../../types";
import { printJson } from "../output";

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

export async function runMineCommand(root: string, opts: MineOptions): Promise<number> {
  if (opts.facts) {
    const facts = await buildFactIndex(root);
    if (opts.json) printJson(facts);
    else process.stdout.write(formatFactIndex(facts));
    return 0;
  }
  if (opts.dryRun) {
    printJson(await mineRequest(root));
    return 0;
  }
  const report = await mine({ root });
  if (opts.json) printJson(report);
  else process.stdout.write(formatReport(report));
  return 0;
}

function formatReport(report: MiningReport): string {
  const lines = [`Prompt version: ${report.prompt_version}`, `Candidates: ${report.candidates.length}`];
  for (const candidate of report.candidates) {
    lines.push(`${candidate.id} [${candidate.kind}] ${candidate.holding}/${candidate.targets}`);
    for (const outlier of candidate.outliers) lines.push(`  ${outlier.file}:${outlier.line}`);
  }
  lines.push(`Dropped: ${report.dropped.length}`);
  for (const dropped of report.dropped) lines.push(`  ${dropped.id} ${dropped.reason}: ${dropped.detail}`);
  lines.push(`Skipped: ${report.skipped_rejected} rejected, ${report.skipped_existing} existing`);
  return `${lines.join("\n")}\n`;
}
