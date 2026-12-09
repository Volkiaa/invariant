import { notImplemented } from "../errors";
import type { CompiledRules, OrderInvariant } from "../types";

export function compileOrder(_invariant: OrderInvariant): CompiledRules {
  throw notImplemented("compilers.order");
}
