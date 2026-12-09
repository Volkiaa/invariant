import { notImplemented } from "../errors";
import type { FactIndex } from "../types";

/** Runs the extractors of the detected frameworks and merges their facts, sorted by file then line. */
export async function buildFactIndex(_root: string): Promise<FactIndex> {
  throw notImplemented("facts.buildFactIndex");
}
