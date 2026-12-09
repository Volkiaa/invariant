import { notImplemented } from "../errors";
import type { CompiledRules, FlowInvariant } from "../types";

export function compileFlow(_invariant: FlowInvariant): CompiledRules {
  throw notImplemented("compilers.flow");
}
