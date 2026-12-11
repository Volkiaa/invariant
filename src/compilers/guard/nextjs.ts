import type { CompiledRules, GuardInvariant, HttpMethod, OpengrepRule } from "../../types";

const HANDLER_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const HANDLER_PATTERNS = [
  "export async function $METHOD($...ARGS) { ... }",
  "export function $METHOD($...ARGS) { ... }",
  "export const $METHOD = async ($...ARGS) => { ... }",
  "export const $METHOD = async ($...ARGS) => ...",
  "export const $METHOD = ($...ARGS) => { ... }",
  "export const $METHOD = ($...ARGS) => ...",
];

const ROUTE_FILE_GLOB = "route.[tj]s";
const ROUTE_FILE_PATTERN = /(^|\/)route\.(ts|js|\[tj\]s|\*)$/;

function routeFileGlobs(scope: string[]): string[] {
  const globs = scope.map((glob) => {
    if (ROUTE_FILE_PATTERN.test(glob)) return glob;
    let base = glob.replace(/\/+$/, "");
    while (/\/[^/]*\*[^/]*$/.test(base)) base = base.slice(0, base.lastIndexOf("/"));
    return base && base !== "**" ? `${base}/**/${ROUTE_FILE_GLOB}` : `**/${ROUTE_FILE_GLOB}`;
  });
  return [...new Set(globs)];
}

function handlerMatch(methods: HttpMethod[] | undefined): OpengrepRule[] {
  return [
    { "pattern-either": HANDLER_PATTERNS.map((pattern) => ({ pattern })) },
    {
      "metavariable-regex": {
        metavariable: "$METHOD",
        regex: `^(${(methods ?? HANDLER_METHODS).join("|")})$`,
      },
    },
  ];
}

function guardShapes(guard: string): string[] {
  return [
    `export async function $METHOD($...ARGS) {\n  ...\n  ${guard}(...)\n  ...\n}`,
    `export function $METHOD($...ARGS) {\n  ...\n  ${guard}(...)\n  ...\n}`,
    `export const $METHOD = async ($...ARGS) => {\n  ...\n  ${guard}(...)\n  ...\n}`,
    `export const $METHOD = async ($...ARGS) => ${guard}(...)`,
    `export const $METHOD = ($...ARGS) => {\n  ...\n  ${guard}(...)\n  ...\n}`,
    `export const $METHOD = ($...ARGS) => ${guard}(...)`,
  ];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function violationPatterns(guard: string, methods: HttpMethod[] | undefined): OpengrepRule {
  const patterns: unknown[] = [...handlerMatch(methods)];
  if (guard.includes("$")) {
    // A `$` in a guard name would become a metavariable in a semgrep pattern.
    patterns.push({ "pattern-not-regex": `(?<![A-Za-z0-9_$.])${escapeRegExp(guard)}\\s*\\(` });
  } else {
    for (const shape of guardShapes(guard)) patterns.push({ "pattern-not": shape });
  }
  return { patterns };
}

export function compileNextjsGuard(invariant: GuardInvariant): CompiledRules {
  const paths = { include: routeFileGlobs(invariant.scope) };
  const { guard, methods } = invariant.guard;
  return {
    targetRule: { paths, patterns: handlerMatch(methods) },
    violationRule: { paths, ...violationPatterns(guard, methods) },
  };
}
