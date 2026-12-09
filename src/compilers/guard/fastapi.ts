import { notImplemented } from "../../errors";
import type { CompiledRules, GuardInvariant } from "../../types";

export function compileFastapiGuard(_invariant: GuardInvariant): CompiledRules {
  throw notImplemented("compilers.guard.fastapi");
}
