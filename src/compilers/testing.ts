import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { scan } from "../engine";
import { guardAliases } from "../extractors/fastapi";
import type { Invariant, Match } from "../types";
import { compileInvariant, targetRuleId, violationRuleId } from "./index";

export const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** Compiles `invariant`, scans `root` with its two rules and splits the matches. */
export async function runCompiled(
  invariant: Invariant,
  root: string,
): Promise<{ targets: Match[]; violations: Match[] }> {
  return splitMatches(invariant, await scanCompiled([invariant], root));
}

/** Compiles `invariants`, scans `root` with all their rules in one config and splits the matches per invariant. */
export async function runCompiledAll(
  invariants: Invariant[],
  root: string,
): Promise<{ invariant: Invariant; targets: Match[]; violations: Match[] }[]> {
  const matches = await scanCompiled(invariants, root);
  return invariants.map((invariant) => ({ invariant, ...splitMatches(invariant, matches) }));
}

async function scanCompiled(invariants: Invariant[], root: string): Promise<Match[]> {
  const aliases = await guardAliases(invariants, root, []);
  const rules = invariants.flatMap((invariant) => {
    const { target, violation } = compileInvariant(invariant, aliases);
    return [target, violation];
  });
  return scan({ rules, root });
}

function splitMatches(invariant: Invariant, matches: Match[]): { targets: Match[]; violations: Match[] } {
  return {
    targets: matches.filter((m) => m.ruleId === targetRuleId(invariant.id)),
    violations: matches.filter((m) => m.ruleId === violationRuleId(invariant.id)),
  };
}

interface ExpectedInvariant {
  invariant: Omit<Invariant, "severity"> & { severity?: Invariant["severity"] };
  expect: { targets: number; holding: number; outliers: string[] };
}

/** The invariant of kind `kind` in fixtures/<fixture>/expected.json, with its expected support. */
export function fixtureInvariant(
  fixture: string,
  kind: Invariant["kind"],
): { invariant: Invariant; expect: ExpectedInvariant["expect"]; root: string } {
  const root = join(REPO_ROOT, "fixtures", fixture);
  const expected = JSON.parse(readFileSync(join(root, "expected.json"), "utf8")) as { invariants: ExpectedInvariant[] };
  const entry = expected.invariants.find((e) => e.invariant.kind === kind);
  if (!entry) throw new Error(`fixtures/${fixture}/expected.json has no ${kind} invariant`);
  return { invariant: { severity: "block", ...entry.invariant } as Invariant, expect: entry.expect, root };
}

/** The file (relative to root) and 1-based line of the only line under root that contains `marker`. */
export function markerLocation(root: string, marker: string): { file: string; line: number } {
  const pattern = new RegExp(`\\b${marker}\\b`);
  const hits = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => statSync(join(root, file)).isFile())
    .flatMap((file) =>
      readFileSync(join(root, file), "utf8")
        .split("\n")
        .flatMap((text, i) => (pattern.test(text) ? [{ file: file.split(sep).join("/"), line: i + 1 }] : [])),
    );
  if (hits.length !== 1) throw new Error(`marker ${marker} found ${hits.length} times under ${root}`);
  return hits[0] as { file: string; line: number };
}
