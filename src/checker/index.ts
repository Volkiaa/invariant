import { classify, compareText, fingerprintMatches, type UnclassifiedViolation } from "../baseline";
import { compileInvariant, targetRuleId, violationRuleId } from "../compilers";
import { scan } from "../engine";
import { InvariantError } from "../errors";
import { guardAliases } from "../extractors/fastapi";
import { loadProject } from "../schema";
import type {
  CheckResult,
  Invariant,
  InvariantResult,
  InvariantStatus,
  Match,
  OpengrepRule,
  Project,
  StatusEntry,
  StatusResult,
} from "../types";

export interface RunCheckOptions {
  root: string;
  /** Check only these invariant ids. */
  ids?: string[];
  /** Paths relative to root. When given, the scan is partial: only these files, no stale status. */
  files?: string[];
  /** Check these invariants instead of the project's (the miner uses this for candidates). */
  invariants?: Invariant[];
}

export async function runCheck(options: RunCheckOptions): Promise<CheckResult> {
  return checkProject(loadProject(options.root), options);
}

export async function runStatus(root: string): Promise<StatusResult> {
  const project = loadProject(root);
  const result = await checkProject(project, {});
  const baseline = new Map<string, StatusEntry["baseline"]>();
  for (const entry of project.baseline.entries) {
    const entries = baseline.get(entry.invariant);
    if (entries) entries.push({ file: entry.file, line: entry.line, fingerprint: entry.fingerprint });
    else baseline.set(entry.invariant, [{ file: entry.file, line: entry.line, fingerprint: entry.fingerprint }]);
  }
  return {
    invariants: result.invariants.map((invariant) => ({
      ...invariant,
      baseline: baseline.get(invariant.id) ?? [],
    })),
  };
}

type CheckScope = Pick<RunCheckOptions, "ids" | "files" | "invariants">;

async function checkProject(project: Project, options: CheckScope): Promise<CheckResult> {
  const invariants = selectInvariants(project.invariants, options);
  const partial = options.files !== undefined;

  const rules: OpengrepRule[] = [];
  const aliases = await guardAliases(invariants, project.root, project.config.exclude);
  for (const invariant of invariants) {
    const compiled = compileInvariant(invariant, aliases);
    rules.push(compiled.target, compiled.violation);
  }
  const matches = await scan({ rules, root: project.root, files: options.files, exclude: project.config.exclude });
  const byRule = groupByRule(matches);

  const unclassified: UnclassifiedViolation[] = [];
  const entries: InvariantResult[] = invariants.map((invariant) => {
    const targets = byRule.get(targetRuleId(invariant.id))?.length ?? 0;
    const found = byRule.get(violationRuleId(invariant.id)) ?? [];
    for (const { match, fingerprint } of fingerprintMatches(invariant.id, found)) {
      unclassified.push({
        invariant: invariant.id,
        file: match.file,
        line: match.startLine,
        fingerprint,
        severity: invariant.severity,
      });
    }
    const status = statusOf({ partial, targets, violations: found.length });
    return {
      id: invariant.id,
      kind: invariant.kind,
      severity: invariant.severity,
      status,
      targets,
      holding: Math.max(0, targets - found.length),
      description: invariant.description,
      ...(invariant.kind === "guard" ? { guard: invariant.guard } : {}),
    };
  });

  const classified = classify(unclassified, project.baseline, {
    ids: invariants.map((invariant) => invariant.id),
    files: options.files,
  });
  const violations = [...classified.new, ...classified.baselined].sort(
    (a, b) => compareText(a.invariant, b.invariant) || compareText(a.file, b.file) || a.line - b.line,
  );
  const blocking = violations.some((violation) => !violation.baselined && violation.severity === "block");
  const stale = entries.some((invariant) => invariant.status === "stale");

  return {
    scan: partial ? "partial" : "full",
    result: blocking || stale ? "fail" : "pass",
    invariants: entries,
    violations,
    resolved_baseline: classified.resolved,
  };
}

function statusOf(seen: { partial: boolean; targets: number; violations: number }): InvariantStatus {
  if (!seen.partial && seen.targets === 0) return "stale";
  return seen.violations > 0 ? "violated" : "ok";
}

function groupByRule(matches: Match[]): Map<string, Match[]> {
  const byRule = new Map<string, Match[]>();
  for (const match of matches) {
    const group = byRule.get(match.ruleId);
    if (group) group.push(match);
    else byRule.set(match.ruleId, [match]);
  }
  return byRule;
}

function selectInvariants(available: Invariant[], options: CheckScope): Invariant[] {
  const candidates = options.invariants ?? available;
  if (options.ids === undefined) return [...candidates].sort(byInvariantId);
  const known = new Map(candidates.map((invariant) => [invariant.id, invariant]));
  const selected = [...new Set(options.ids)].map((id) => {
    const invariant = known.get(id);
    if (!invariant) throw new InvariantError(`no invariant with id "${id}"`);
    return invariant;
  });
  return selected.sort(byInvariantId);
}

function byInvariantId(a: Invariant, b: Invariant): number {
  return compareText(a.id, b.id);
}
