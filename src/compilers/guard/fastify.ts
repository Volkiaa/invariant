import { type CompiledRules, type GuardInvariant, HTTP_METHODS, type HttpMethod, type OpengrepRule } from "../../types";

const ROUTE_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "all"];
const HOOK_EVENTS = ["preHandler", "onRequest"];

function routeMethods(methods: HttpMethod[] | undefined): string[] {
  return methods === undefined ? ROUTE_METHODS : [...methods.map((method) => method.toLowerCase()), "all"];
}

function routeRegistrationPatterns(methods: HttpMethod[] | undefined): OpengrepRule[] {
  const patterns: OpengrepRule[] = [
    {
      patterns: [
        { pattern: "$FASTIFY.$METHOD($PATH, $HANDLER, ...)" },
        {
          "metavariable-regex": {
            metavariable: "$METHOD",
            regex: `^(${routeMethods(methods).join("|")})$`,
          },
        },
      ],
    },
  ];
  patterns.push(routeCallPattern(methods));
  return patterns;
}

// A route whose method is not one literal stays a target: missing a guarded method would let check pass silently.
function routeCallPattern(methods: HttpMethod[] | undefined): OpengrepRule {
  const excluded = methods === undefined ? [] : HTTP_METHODS.filter((method) => !methods.includes(method));
  return {
    patterns: [
      { pattern: "$FASTIFY.route(...)" },
      ...excluded.flatMap((method) => [
        { "pattern-not": `$FASTIFY.route({ ..., method: "${method}", ... })` },
        { "pattern-not": `$FASTIFY.route({ ..., method: '${method}', ... })` },
      ]),
    ],
  };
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
  const { guard, methods } = invariant.guard;
  return {
    targetRule: { "pattern-either": routeRegistrationPatterns(methods) },
    violationRule: {
      patterns: [
        { "pattern-either": routeRegistrationPatterns(methods) },
        ...HOOK_EVENTS.flatMap((event) => routesAfterHook(event, guard)),
        ...guardAppliedPatterns(guard).map((applied) => ({ "pattern-not": applied })),
      ],
    },
  };
}
