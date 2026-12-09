import type { CompiledRules, GuardInvariant } from "../../types";

const ROUTE_METHODS = "^(get|post|put|patch|delete)$";

/** Target: every function decorated with `@<router>.<method>(...)`. Violation: a target with no guard. */
export function compileFastapiGuard(invariant: GuardInvariant): CompiledRules {
  const { guard } = invariant.guard;
  const routeDecorator = "@$ROUTER.$METHOD(...)";
  const targetPatterns = [
    { pattern: `${routeDecorator}\ndef $HANDLER(...):\n  ...` },
    { "metavariable-regex": { metavariable: "$METHOD", regex: ROUTE_METHODS } },
  ];

  return {
    targetRule: { patterns: targetPatterns },
    violationRule: {
      patterns: [
        ...targetPatterns,
        { "pattern-not": `${routeDecorator}\ndef $HANDLER(..., $PARAM=Depends(${guard}), ...):\n  ...` },
        {
          "pattern-not": `@$ROUTER.$METHOD(..., dependencies=[..., Depends(${guard}), ...], ...)\ndef $HANDLER(...):\n  ...`,
        },
        { "pattern-not": `${routeDecorator}\ndef $HANDLER(...):\n  ...\n  ${guard}(...)\n  ...` },
        // A router dependency sits outside the handler, so only a statement sequence can enclose it.
        { "pattern-not-inside": `...\nAPIRouter(..., dependencies=[..., Depends(${guard}), ...], ...)\n...` },
      ],
    },
  };
}
