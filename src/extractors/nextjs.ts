import { scan } from "../engine";
import type { HandlerFact, OpengrepRule, PartialFactIndex } from "../types";

const HANDLER_METHODS = "^(GET|POST|PUT|PATCH|DELETE)$";

const HANDLER_PATTERNS = [
  "export async function $METHOD($...ARGS) { ... }",
  "export function $METHOD($...ARGS) { ... }",
  "export const $METHOD = async ($...ARGS) => { ... }",
  "export const $METHOD = async ($...ARGS) => $EXPR",
  "export const $METHOD = ($...ARGS) => { ... }",
  "export const $METHOD = ($...ARGS) => $EXPR",
];

const RULE_PACK: OpengrepRule[] = [
  {
    id: "nextjs-handler",
    languages: ["javascript", "typescript"],
    message: "Next.js route handler",
    severity: "INFO",
    paths: { include: ["**/route.ts", "**/route.js"] },
    patterns: [
      { "pattern-either": HANDLER_PATTERNS.map((pattern) => ({ pattern })) },
      { "metavariable-regex": { metavariable: "$METHOD", regex: HANDLER_METHODS } },
    ],
  },
];

const MAX_SNIPPET_LINES = 20;
const ROUTE_FILE = /^app\/(?:(.*)\/)?route\.[tj]s$/;
const FUNCTION_DECLARATION = /^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/;
const CONST_DECLARATION = /^export\s+const\s+([A-Za-z_$][\w$]*)\s*=/;
const CALL = /(?<![\w$])([A-Za-z_$][\w$]*(?:\s*\??\.\s*[A-Za-z_$][\w$]*)*)\s*\(/g;
const KEYWORDS = new Set([
  "async",
  "await",
  "catch",
  "delete",
  "do",
  "else",
  "for",
  "function",
  "if",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "switch",
  "throw",
  "typeof",
  "void",
  "while",
  "yield",
]);

export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: RULE_PACK, root, exclude });
  const handlers = new Map<string, HandlerFact>();
  for (const match of matches) {
    const route = routeOf(match.file);
    if (route === undefined) continue;
    const parsed = parseHandler(match.matchedText);
    if (parsed === undefined) continue;
    const key = `${match.file}:${match.startLine}:${parsed.method}`;
    if (handlers.has(key)) continue;
    handlers.set(key, {
      framework: "nextjs",
      file: match.file,
      line: match.startLine,
      method: parsed.method,
      route,
      // The extractor sees no invariant, so every body callee is a possible guard that M1 counts.
      guards: parsed.calls,
      calls: parsed.calls,
      snippet: cutSnippet(match.matchedText.trimEnd()),
    });
  }
  return { handlers: [...handlers.values()] };
}

function routeOf(file: string): string | undefined {
  const match = ROUTE_FILE.exec(file);
  if (match === null) return undefined;
  const segments = (match[1]?.split("/") ?? []).filter((segment) => !/^\(.*\)$/.test(segment));
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

function parseHandler(text: string): { method: string; calls: string[] } | undefined {
  const declaration = FUNCTION_DECLARATION.exec(text);
  if (declaration?.[1] !== undefined) {
    return { method: declaration[1], calls: callsIn(functionBody(text)) };
  }
  const constant = CONST_DECLARATION.exec(text);
  if (constant?.[1] !== undefined) {
    return { method: constant[1], calls: callsIn(arrowBody(text)) };
  }
  return undefined;
}

function functionBody(text: string): string {
  const paramsEnd = closingParenthesis(text, text.indexOf("("));
  const open = paramsEnd === -1 ? -1 : text.indexOf("{", paramsEnd);
  const close = text.lastIndexOf("}");
  return open === -1 || close <= open ? "" : text.slice(open + 1, close);
}

function arrowBody(text: string): string {
  const arrow = text.indexOf("=>");
  if (arrow === -1) return "";
  const expression = text.slice(arrow + 2).trimStart();
  if (!expression.startsWith("{")) return expression;
  return expression.slice(1, expression.lastIndexOf("}"));
}

function closingParenthesis(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === "(") depth++;
    else if (text[index] === ")" && --depth === 0) return index;
  }
  return -1;
}

function callsIn(body: string): string[] {
  const calls = new Set<string>();
  for (const match of codeOnly(body).matchAll(CALL)) {
    const callee = match[1]?.replace(/\s+/g, "").replace(/\?\./g, ".");
    if (callee !== undefined && !KEYWORDS.has(callee)) calls.add(callee);
  }
  return [...calls];
}

/** Replaces comments and the contents of string and template literals with spaces. */
function codeOnly(text: string): string {
  let code = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "/" && text[index + 1] === "/") {
      index += 2;
      while (index < text.length && text[index] !== "\n") index++;
      code += " ";
    } else if (char === "/" && text[index + 1] === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index++;
      index++;
      code += " ";
    } else if (char === '"' || char === "'" || char === "`") {
      const quote = char;
      index++;
      while (index < text.length && text[index] !== quote) {
        if (text[index] === "\\") index++;
        index++;
      }
      code += " ";
    } else {
      code += char;
    }
  }
  return code;
}

function cutSnippet(snippet: string): string {
  const lines = snippet.split("\n");
  return lines.length <= MAX_SNIPPET_LINES ? snippet : lines.slice(0, MAX_SNIPPET_LINES).join("\n");
}
