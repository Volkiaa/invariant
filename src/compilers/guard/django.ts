import { notImplemented } from "../../errors";
import type { CompiledRules, GuardInvariant } from "../../types";

export function compileDjangoGuard(_invariant: GuardInvariant): CompiledRules {
  throw notImplemented("compilers.guard.django");
}
