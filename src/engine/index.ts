import { notImplemented } from "../errors";
import type { Match, OpengrepRule } from "../types";

export interface ScanOptions {
  rules: OpengrepRule[];
  root: string;
  /** Paths relative to root. When given, only these files are scanned. */
  files?: string[];
  /** Globs relative to root that are never scanned. */
  exclude?: string[];
}

/** Returns the path of the verified, cached Opengrep binary; downloads it on first use. */
export async function ensureOpengrep(): Promise<string> {
  throw notImplemented("engine.ensureOpengrep");
}

export async function scan(_options: ScanOptions): Promise<Match[]> {
  throw notImplemented("engine.scan");
}
