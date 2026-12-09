import type { CompiledRules, ForbiddenInvariant, OpengrepRule } from "../types";

const TARGET_PATTERN = "(?s)\\A";

interface DottedCall {
  module: string;
  method: string;
}

function splitCall(call: string): DottedCall | undefined {
  const dot = call.lastIndexOf(".");
  if (dot === -1) return undefined;
  return { module: call.slice(0, dot), method: call.slice(dot + 1) };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function moduleRegex(module: string, language: ForbiddenInvariant["language"]): string {
  const escaped = escapeRegex(module);
  return language === "js" ? `^(node:)?${escaped}$` : `^${escaped}$`;
}

function namespacePatterns(language: ForbiddenInvariant["language"], call: DottedCall): OpengrepRule[] {
  const importPatterns =
    language === "js"
      ? [
          'import * as $NAMESPACE from "$MODULE"\n...',
          'import $NAMESPACE from "$MODULE"\n...',
          'const $NAMESPACE = require("$MODULE")\n...',
        ]
      : ["import $MODULE as $NAMESPACE\n..."];
  return importPatterns.map((patternInside) => ({
    patterns: [
      { "pattern-inside": patternInside },
      { "metavariable-regex": { metavariable: "$MODULE", regex: moduleRegex(call.module, language) } },
      { pattern: `$NAMESPACE.${call.method}(...)` },
    ],
  }));
}

function violationRule(invariant: ForbiddenInvariant): OpengrepRule {
  const { call } = invariant.forbidden;
  const dotted = splitCall(call);
  const alternatives: OpengrepRule[] = [{ pattern: `${call}(...)` }];
  if (dotted) alternatives.push(...namespacePatterns(invariant.language, dotted));
  return { "pattern-either": alternatives };
}

export function compileForbidden(invariant: ForbiddenInvariant): CompiledRules {
  return {
    targetRule: { "pattern-regex": TARGET_PATTERN },
    violationRule: violationRule(invariant),
  };
}
