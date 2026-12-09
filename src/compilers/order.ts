import type { CompiledRules, Language, OpengrepRule, OrderInvariant } from "../types";

type CallContext = (call: string) => string[];

const DIRECT: CallContext = (call) => [call];
const JS_IF: CallContext = (call) => ["if (...) {", "  ...", `  ${call}`, "  ...", "}"];
const JS_TRY: CallContext = (call) => ["try {", "  ...", `  ${call}`, "  ...", "} catch ($E) {", "  ...", "}"];
const PYTHON_IF: CallContext = (call) => ["if ...:", "  ...", `  ${call}`, "  ..."];
const PYTHON_TRY: CallContext = (call) => ["try:", "  ...", `  ${call}`, "  ...", "except $E:", "  ..."];

function callContexts(language: Language): CallContext[] {
  return language === "python" ? [DIRECT, PYTHON_IF, PYTHON_TRY] : [DIRECT, JS_IF, JS_TRY];
}

// `$...NAME` binds a statement sequence; `...` would match across a nested function boundary.
function targetBodies(language: Language, then: string): string[][] {
  return callContexts(language).map((context) => ["$...B", ...context(then), "$...A"]);
}

// A region ends at the then call, so an earlier first excuses that call and not a later one.
function safeRegions(language: Language, first: string, then: string): OpengrepRule[] {
  return callContexts(language).map((context) => ({ pattern: [...context(first), "...", then].join("\n") }));
}

// An arrow function assigned to a variable already matches the function pattern, so skip it there.
function functions(language: Language, statements: string[]): OpengrepRule[] {
  const body = statements.map((line) => `  ${line}`).join("\n");
  if (language === "python") return [{ pattern: `def $FUNC(...):\n${body}` }];
  return [
    { pattern: `function $FUNC(...) {\n${body}\n}` },
    {
      patterns: [
        { pattern: `(...) => {\n${body}\n}` },
        {
          "pattern-not-inside": {
            "pattern-either": [
              { pattern: "const $VAR = ..." },
              { pattern: "let $VAR = ..." },
              { pattern: "var $VAR = ..." },
            ],
          },
        },
      ],
    },
  ];
}

/** Compiles an Order invariant to its target rule and its violation rule. A pure function. */
export function compileOrder(invariant: OrderInvariant): CompiledRules {
  const first = `${invariant.order.first}(...)`;
  const then = `${invariant.order.then}(...)`;
  const targets = targetBodies(invariant.language, then).flatMap((statements) =>
    functions(invariant.language, statements),
  );
  return {
    targetRule: { "pattern-either": targets },
    violationRule: {
      patterns: [
        { pattern: then },
        { "pattern-not-inside": { "pattern-either": safeRegions(invariant.language, first, then) } },
      ],
    },
  };
}
