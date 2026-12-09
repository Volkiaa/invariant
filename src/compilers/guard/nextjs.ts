import { notImplemented } from "../../errors";
import type { CompiledRules, GuardInvariant } from "../../types";

export function compileNextjsGuard(_invariant: GuardInvariant): CompiledRules {
  throw notImplemented("compilers.guard.nextjs");
}
