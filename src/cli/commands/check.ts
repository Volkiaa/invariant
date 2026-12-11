import type { Command } from "commander";
import { updateBaseline, writeBaseline } from "../../baseline";
import { changedFiles } from "../../changed";
import { runCheck } from "../../checker";
import { formatGuard } from "../../guard";
import { loadProject } from "../../schema";
import { matchesScope } from "../../scope";
import type { CheckResult, Violation } from "../../types";
import { printJson } from "../output";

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

export async function runCheckCommand(root: string, opts: CheckOptions): Promise<number> {
  if (opts.updateBaseline) return updateBaselineEntries(root, [...new Set(opts.updateBaseline)], opts.json);
  const files = opts.changed ? await changedScopeFiles(root) : undefined;
  if (files) process.stderr.write(`Partial scan of ${files.length} changed files; CI scans the full repository.\n`);
  const result = await runCheck({ root, files });
  if (opts.json) printJson(result);
  else process.stdout.write(formatCheck(result));
  return result.result === "fail" ? 1 : 0;
}

// A file outside every invariant's scope cannot hold a violation.
async function changedScopeFiles(root: string): Promise<string[]> {
  const project = loadProject(root);
  const exclude = project.config.exclude;
  const files = await changedFiles(root);
  return files.filter((file) => project.invariants.some((invariant) => matchesScope(file, invariant.scope, exclude)));
}

async function updateBaselineEntries(root: string, ids: string[], json?: boolean): Promise<number> {
  const project = loadProject(root);
  const result = await runCheck({ root, ids });
  const updated = updateBaseline(project.baseline, ids, result.violations);
  writeBaseline(project.root, updated);
  if (json) {
    printJson(updated);
    return 0;
  }
  const counts = new Map<string, number>();
  for (const entry of updated.entries) counts.set(entry.invariant, (counts.get(entry.invariant) ?? 0) + 1);
  for (const id of ids) {
    const count = counts.get(id) ?? 0;
    process.stdout.write(`${id}: ${count} ${count === 1 ? "entry" : "entries"} written\n`);
  }
  return 0;
}

function formatCheck(result: CheckResult): string {
  const byInvariant = new Map<string, Violation[]>();
  for (const violation of result.violations) {
    const group = byInvariant.get(violation.invariant);
    if (group) group.push(violation);
    else byInvariant.set(violation.invariant, [violation]);
  }
  const lines = result.invariants.flatMap((invariant) =>
    (byInvariant.get(invariant.id) ?? []).map(
      (violation) =>
        `${violation.file}:${violation.line} ${violation.invariant} [${violation.severity}] ${invariant.description}${invariant.guard === undefined ? "" : ` (guard: ${formatGuard(invariant.guard)})`}`,
    ),
  );
  lines.push(`Baselined: ${result.violations.filter((violation) => violation.baselined).length}`);
  const stale = result.invariants.filter((invariant) => invariant.status === "stale").map((invariant) => invariant.id);
  if (stale.length > 0) lines.push(`Stale: ${stale.join(", ")}`);
  for (const entry of result.resolved_baseline) {
    lines.push(`Resolved: ${entry.invariant} ${entry.file} ${entry.fingerprint}`);
  }
  lines.push(`Result: ${result.result}`);
  return `${lines.join("\n")}\n`;
}
