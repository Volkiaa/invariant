import type { CompiledRules, GuardInvariant, OpengrepRule } from "../../types";

const HANDLER = "def $HANDLER($FIRST, $...ARGS):\n  ...";

function handlerPatterns(): OpengrepRule[] {
  return [{ pattern: HANDLER }, { "metavariable-regex": { metavariable: "$FIRST", regex: "^request$" } }];
}

export function compileDjangoGuard(invariant: GuardInvariant): CompiledRules {
  const guard = invariant.guard.guard;
  return {
    targetRule: { patterns: handlerPatterns() },
    violationRule: {
      patterns: [
        ...handlerPatterns(),
        // Each negative binds its own metavariables, and the call comes first: Opengrep ignores the exclusions otherwise.
        { "pattern-not-inside": `def $CALLER($...CALLER_ARGS):\n  ...\n  ${guard}(...)` },
        { "pattern-not-inside": `@${guard}\ndef $DECORATED($...DECORATED_ARGS):\n  ...` },
        { "pattern-not-inside": `@${guard}(...)\ndef $DECORATOR_CALL($...DECORATOR_CALL_ARGS):\n  ...` },
      ],
    },
  };
}
