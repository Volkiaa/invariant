import { notImplemented } from "../errors";
import type { Framework } from "../types";

export function detectFrameworks(_root: string): Framework[] {
  throw notImplemented("extractors.detect");
}
