import { notImplemented } from "../../errors";
import type { CompiledRules, GuardInvariant } from "../../types";

export function compileFastifyGuard(_invariant: GuardInvariant): CompiledRules {
  throw notImplemented("compilers.guard.fastify");
}
