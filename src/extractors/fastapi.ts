import { notImplemented } from "../errors";
import type { PartialFactIndex } from "../types";

export async function extract(_root: string, _exclude: string[]): Promise<PartialFactIndex> {
  throw notImplemented("extractors.fastapi");
}
