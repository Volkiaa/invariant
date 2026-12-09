import { notImplemented } from "../errors";
import type { CheckResult, Invariant, StatusResult } from "../types";

export interface RunCheckOptions {
  root: string;
  /** Check only these invariant ids. */
  ids?: string[];
  /** Paths relative to root. When given, the scan is partial: only these files, no stale status. */
  files?: string[];
  /** Check these invariants instead of the project's (the miner uses this for candidates). */
  invariants?: Invariant[];
}

export async function runCheck(_options: RunCheckOptions): Promise<CheckResult> {
  throw notImplemented("checker.runCheck");
}

export async function runStatus(_root: string): Promise<StatusResult> {
  throw notImplemented("checker.runStatus");
}
