import { aliasesForGuard } from "../extractors/fastapi";
import type { CompiledInvariant, CompiledRules, Invariant, Language } from "../types";
import { compileFlow } from "./flow";
import { compileForbidden } from "./forbidden";
import { compileDjangoGuard } from "./guard/django";
import { compileExpressGuard } from "./guard/express";
import { compileFastapiGuard } from "./guard/fastapi";
import { compileFastifyGuard } from "./guard/fastify";
import { compileNextjsGuard } from "./guard/nextjs";
import { compileOrder } from "./order";

const OPENGREP_LANGUAGES: Record<Language, string[]> = {
  js: ["javascript", "typescript"],
  python: ["python"],
};

export function targetRuleId(invariantId: string): string {
  return `${invariantId}.target`;
}

export function violationRuleId(invariantId: string): string {
  return `${invariantId}.violation`;
}

function compileParts(invariant: Invariant, aliases: Map<string, string[]>): CompiledRules {
  switch (invariant.kind) {
    case "guard":
      switch (invariant.guard.framework) {
        case "express":
          return compileExpressGuard(invariant);
        case "fastify":
          return compileFastifyGuard(invariant);
        case "nextjs":
          return compileNextjsGuard(invariant);
        case "django":
          return compileDjangoGuard(invariant);
        case "fastapi":
          return compileFastapiGuard(invariant, aliasesForGuard(aliases, invariant.guard.guard));
      }
      break;
    case "flow":
      return compileFlow(invariant);
    case "order":
      return compileOrder(invariant);
    case "forbidden":
      return compileForbidden(invariant);
  }
}

/** Compiles an invariant to its target rule and its violation rule. A pure function of its inputs. */
export function compileInvariant(invariant: Invariant, aliases: Map<string, string[]>): CompiledInvariant {
  const parts = compileParts(invariant, aliases);
  const common = {
    languages: OPENGREP_LANGUAGES[invariant.language],
    paths: { include: invariant.scope },
  };
  return {
    target: {
      id: targetRuleId(invariant.id),
      message: `Target of invariant ${invariant.id}`,
      severity: "INFO",
      ...common,
      ...parts.targetRule,
    },
    violation: {
      id: violationRuleId(invariant.id),
      message: `${invariant.id}: ${invariant.description}`,
      severity: invariant.severity === "block" ? "ERROR" : "WARNING",
      ...common,
      ...parts.violationRule,
    },
  };
}
