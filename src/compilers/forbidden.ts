import { notImplemented } from "../errors";
import type { CompiledRules, ForbiddenInvariant } from "../types";

export function compileForbidden(_invariant: ForbiddenInvariant): CompiledRules {
  throw notImplemented("compilers.forbidden");
}
