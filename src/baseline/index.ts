import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Baseline, BaselineEntry, Match, ResolvedBaselineEntry, Violation } from "../types";

export type UnclassifiedViolation = Omit<Violation, "baselined">;

export interface ScannedScope {
  ids: string[];
  files?: string[];
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function fingerprintText(invariantId: string, file: string, normalizedText: string, n: number): string {
  const digest = createHash("sha256").update(`${invariantId}\0${file}\0${normalizedText}\0${n}`).digest("hex");
  return `sha256:${digest}`;
}

export function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sortEntries(entries: BaselineEntry[]): BaselineEntry[] {
  return [...entries].sort(
    (a, b) =>
      compareText(a.invariant, b.invariant) || compareText(a.file, b.file) || compareText(a.fingerprint, b.fingerprint),
  );
}

function joinKey(first: string, second: string): string {
  return `${first}\0${second}`;
}

/** Fingerprints the violation matches of one invariant, in file order (see the spec for the format). */
export function fingerprintMatches(invariantId: string, matches: Match[]): { match: Match; fingerprint: string }[] {
  const seen = new Map<string, number>();
  const ordered = [...matches].sort((a, b) => compareText(a.file, b.file) || a.startLine - b.startLine);
  return ordered.map((match) => {
    const normalizedText = normalizeText(match.matchedText);
    const key = joinKey(match.file, normalizedText);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { match, fingerprint: fingerprintText(invariantId, match.file, normalizedText, n) };
  });
}

export function classify(
  violations: UnclassifiedViolation[],
  baseline: Baseline,
  scanned: ScannedScope,
): { new: Violation[]; baselined: Violation[]; resolved: ResolvedBaselineEntry[] } {
  const baselineKeys = new Set(baseline.entries.map((entry) => joinKey(entry.invariant, entry.fingerprint)));
  const currentKeys = new Set(violations.map((violation) => joinKey(violation.invariant, violation.fingerprint)));
  const ids = new Set(scanned.ids);
  const files = scanned.files ? new Set(scanned.files) : undefined;

  const result: { new: Violation[]; baselined: Violation[]; resolved: ResolvedBaselineEntry[] } = {
    new: [],
    baselined: [],
    resolved: [],
  };
  for (const violation of violations) {
    const baselined = baselineKeys.has(joinKey(violation.invariant, violation.fingerprint));
    if (baselined) {
      result.baselined.push({ ...violation, baselined });
    } else {
      result.new.push({ ...violation, baselined });
    }
  }
  for (const entry of baseline.entries) {
    if (!ids.has(entry.invariant)) continue;
    if (files && !files.has(entry.file)) continue;
    if (currentKeys.has(joinKey(entry.invariant, entry.fingerprint))) continue;
    result.resolved.push({ invariant: entry.invariant, file: entry.file, fingerprint: entry.fingerprint });
  }
  return result;
}

/** Replaces the entries of `ids` with `violations` of those ids; keeps all other entries; sorts. */
export function updateBaseline(baseline: Baseline, ids: string[], violations: UnclassifiedViolation[]): Baseline {
  const updated = new Set(ids);
  const kept = baseline.entries.filter((entry) => !updated.has(entry.invariant));
  const replaced = violations
    .filter((violation) => updated.has(violation.invariant))
    .map((violation) => ({
      invariant: violation.invariant,
      file: violation.file,
      line: violation.line,
      fingerprint: violation.fingerprint,
    }));
  return { version: baseline.version, entries: sortEntries([...kept, ...replaced]) };
}

/** The `.invariant/baseline.json` content: sorted, with 2-space indent and a final newline. */
export function baselineText(baseline: Baseline): string {
  return `${JSON.stringify({ version: baseline.version, entries: sortEntries(baseline.entries) }, null, 2)}\n`;
}

/** Writes `.invariant/baseline.json` sorted, with 2-space indent and a final newline. */
export function writeBaseline(root: string, baseline: Baseline): void {
  const directory = join(root, ".invariant");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "baseline.json"), baselineText(baseline));
}
