import type { CompiledRules, GuardInvariant, OpengrepRule } from "../../types";

const ROUTE_METHOD = "^(get|post|put|patch|delete|head|options|all)$";
const HOOK_EVENTS = ["preHandler", "onRequest"];

function routeRegistrationPatterns(): OpengrepRule[] {
  return [
    {
      patterns: [
        { pattern: "$FASTIFY.$METHOD($PATH, $HANDLER, ...)" },
        { "metavariable-regex": { metavariable: "$METHOD", regex: ROUTE_METHOD } },
      ],
    },
    { pattern: "$FASTIFY.route(...)" },
  ];
}

function guardAppliedPatterns(guard: string): OpengrepRule[] {
  const guardCall = { pattern: `${guard}(...)` };
  const guardOptions = HOOK_EVENTS.flatMap((option) => [
    { pattern: `{ ..., ${option}: ${guard}, ... }` },
    { pattern: `{ ..., ${option}: [..., ${guard}, ...], ... }` },
  ]);
  return [
    {
      patterns: [
        { pattern: "$FASTIFY.$METHOD($PATH, $HANDLER)" },
        { "metavariable-pattern": { metavariable: "$HANDLER", ...guardCall } },
      ],
    },
    {
      patterns: [
        { pattern: "$FASTIFY.$METHOD($PATH, $OPTS, $HANDLER, ...)" },
        { "metavariable-pattern": { metavariable: "$HANDLER", ...guardCall } },
      ],
    },
    {
      patterns: [
        { pattern: "$FASTIFY.$METHOD($PATH, $OPTS, ...)" },
        { "metavariable-pattern": { metavariable: "$OPTS", "pattern-either": guardOptions } },
      ],
    },
    {
      patterns: [
        { pattern: "$FASTIFY.route($OPTS)" },
        {
          "metavariable-pattern": {
            metavariable: "$OPTS",
            "pattern-either": [...guardOptions, guardCall],
          },
        },
      ],
    },
  ];
}

function routesAfterHook(event: string, guard: string): OpengrepRule[] {
  return [`$FASTIFY.addHook("${event}", ${guard});\n...`, `addHook("${event}", ${guard});\n...`].map((pattern) => ({
    "pattern-not-inside": { pattern },
  }));
}

export function compileFastifyGuard(invariant: GuardInvariant): CompiledRules {
  const { guard } = invariant.guard;
  return {
    targetRule: { "pattern-either": routeRegistrationPatterns() },
    violationRule: {
      patterns: [
        { "pattern-either": routeRegistrationPatterns() },
        ...HOOK_EVENTS.flatMap((event) => routesAfterHook(event, guard)),
        ...guardAppliedPatterns(guard).map((applied) => ({ "pattern-not": applied })),
      ],
    },
  };
}
