import { notImplemented } from "../errors";
import type { MiningReport } from "../types";

export async function mine(_options: { root: string }): Promise<MiningReport> {
  throw notImplemented("miner.mine");
}
