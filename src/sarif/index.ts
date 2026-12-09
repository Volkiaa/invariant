import { notImplemented } from "../errors";
import type { CheckResult, Invariant } from "../types";

/** Converts the new violations of a check result to a SARIF 2.1.0 log. */
export function toSarif(_result: CheckResult, _invariants: Invariant[]): object {
  throw notImplemented("sarif.toSarif");
}
