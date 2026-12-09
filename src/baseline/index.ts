import { notImplemented } from "../errors";
import type { Baseline, Match, ResolvedBaselineEntry, Violation } from "../types";

export type UnclassifiedViolation = Omit<Violation, "baselined">;

/** Fingerprints the violation matches of one invariant, in file order (see the spec for the format). */
export function fingerprintMatches(_invariantId: string, _matches: Match[]): { match: Match; fingerprint: string }[] {
  throw notImplemented("baseline.fingerprintMatches");
}

export function classify(
  _violations: UnclassifiedViolation[],
  _baseline: Baseline,
): { new: Violation[]; baselined: Violation[]; resolved: ResolvedBaselineEntry[] } {
  throw notImplemented("baseline.classify");
}

/** Replaces the entries of `ids` with `violations` of those ids; keeps all other entries; sorts. */
export function updateBaseline(_baseline: Baseline, _ids: string[], _violations: UnclassifiedViolation[]): Baseline {
  throw notImplemented("baseline.updateBaseline");
}

/** Writes `.invariant/baseline.json` sorted, with 2-space indent and a final newline. */
export function writeBaseline(_root: string, _baseline: Baseline): void {
  throw notImplemented("baseline.writeBaseline");
}
