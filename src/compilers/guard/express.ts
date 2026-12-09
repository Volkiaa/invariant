import { notImplemented } from "../../errors";
import type { CompiledRules, GuardInvariant } from "../../types";

export function compileExpressGuard(_invariant: GuardInvariant): CompiledRules {
  throw notImplemented("compilers.guard.express");
}
