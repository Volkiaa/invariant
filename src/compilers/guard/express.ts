import type { CompiledRules, GuardInvariant, OpengrepRule } from "../../types";
import { lowerMethodRegex } from "./methods";

const ROUTE_METHODS = ["get", "post", "put", "patch", "delete"];

export function compileExpressGuard(invariant: GuardInvariant): CompiledRules {
  const guard = invariant.guard.guard;
  const routes: OpengrepRule[] = [
    { pattern: "$ROUTE.$METHOD($PATH, $HANDLER, ...)" },
    {
      "metavariable-regex": {
        metavariable: "$METHOD",
        regex: lowerMethodRegex(invariant.guard.methods, ROUTE_METHODS),
      },
    },
  ];
  // `use` and the handler body lie outside the call's range, so they need their own pattern.
  const handlerCall = `$ROUTE.$METHOD(..., (...) => {
  ...
  ${guard}(...)
  ...
}, ...)`;
  const fileUse = `...
$APP.use(..., ${guard}, ...)
...`;
  return {
    targetRule: { patterns: routes },
    violationRule: {
      patterns: [
        ...routes,
        { "pattern-not": `$ROUTE.$METHOD(..., ${guard}, ...)` },
        { "pattern-not-inside": fileUse },
        { "pattern-not": handlerCall },
      ],
    },
  };
}
