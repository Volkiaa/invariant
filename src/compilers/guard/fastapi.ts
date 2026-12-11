import type { CompiledRules, GuardInvariant } from "../../types";
import { lowerMethodRegex } from "./methods";

const ROUTE_METHODS = ["get", "post", "put", "patch", "delete"];

/** Target: every function decorated with `@<router>.<method>(...)`. Violation: a target with no guard. */
export function compileFastapiGuard(invariant: GuardInvariant, aliases: string[]): CompiledRules {
  const { guard } = invariant.guard;
  const routeDecorator = "@$ROUTER.$METHOD(...)";
  const targetPatterns = [
    { pattern: `${routeDecorator}\ndef $HANDLER(...):\n  ...` },
    {
      "metavariable-regex": {
        metavariable: "$METHOD",
        regex: lowerMethodRegex(invariant.guard.methods, ROUTE_METHODS),
      },
    },
  ];
  const aliasPatterns = aliases.flatMap((alias) => [
    { "pattern-not": `${routeDecorator}\ndef $HANDLER(..., $PARAM: ${alias}, ...):\n  ...` },
    { "pattern-not": `${routeDecorator}\ndef $HANDLER(..., $PARAM: $MOD.${alias}, ...):\n  ...` },
  ]);

  return {
    targetRule: { patterns: targetPatterns },
    violationRule: {
      patterns: [
        ...targetPatterns,
        { "pattern-not": `${routeDecorator}\ndef $HANDLER(..., $PARAM=Depends(${guard}), ...):\n  ...` },
        {
          "pattern-not": `${routeDecorator}\ndef $HANDLER(..., $PARAM: Annotated[..., Depends(${guard}), ...], ...):\n  ...`,
        },
        {
          "pattern-not": `@$ROUTER.$METHOD(..., dependencies=[..., Depends(${guard}), ...], ...)\ndef $HANDLER(...):\n  ...`,
        },
        // A router dependency sits outside the handler, so only a statement sequence can enclose it.
        { "pattern-not-inside": `...\nAPIRouter(..., dependencies=[..., Depends(${guard}), ...], ...)\n...` },
        ...aliasPatterns,
      ],
    },
  };
}
