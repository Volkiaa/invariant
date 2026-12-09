import { scan } from "../engine";
import type { HandlerFact, Match, OpengrepRule, PartialFactIndex } from "../types";

const LANGUAGES = ["javascript", "typescript"];
const ROUTE_RULE_ID = "express.route";
const CALL_RULE_ID = "express.call";
const USE_RULE_ID = "express.use";
const MAX_SNIPPET_LINES = 20;

const DOTTED_NAME = "^[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*)*$";
const DOTTED_NAME_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const CALLEE_RE = /^\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/;
const METHOD_RE = /\.([A-Za-z_$][\w$]*)\s*\(/;

const RULES: OpengrepRule[] = [
  {
    id: ROUTE_RULE_ID,
    languages: LANGUAGES,
    message: "Express route registration",
    severity: "INFO",
    patterns: [
      { pattern: "$ROUTE.$METHOD($PATH, ..., $HANDLER)" },
      { "metavariable-regex": { metavariable: "$METHOD", regex: "^(get|post|put|patch|delete|all)$" } },
      { "metavariable-regex": { metavariable: "$PATH", regex: "^[\"'`]/" } },
    ],
  },
  {
    id: CALL_RULE_ID,
    languages: LANGUAGES,
    message: "Call inside an Express route",
    severity: "INFO",
    patterns: [
      { pattern: "$CALLEE(...)" },
      { "metavariable-regex": { metavariable: "$CALLEE", regex: DOTTED_NAME } },
      { "pattern-inside": "$ROUTE.$METHOD($PATH, ..., $HANDLER)" },
    ],
  },
  {
    id: USE_RULE_ID,
    languages: LANGUAGES,
    message: "Express middleware",
    severity: "INFO",
    pattern: "$ROUTE.use(...)",
  },
];

interface Span {
  start: number;
  end: number;
}

export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: RULES, root, exclude });
  const useGuards = middlewareByFile(matches.filter((match) => match.ruleId === USE_RULE_ID));
  const calls = matches.filter((match) => match.ruleId === CALL_RULE_ID);
  const handlers = matches
    .filter((match) => match.ruleId === ROUTE_RULE_ID)
    .flatMap((route) => handlerOf(route, calls, useGuards.get(route.file) ?? []));
  return { handlers };
}

function handlerOf(route: Match, calls: Match[], fileGuards: string[]): HandlerFact[] {
  const args = splitArguments(route.matchedText);
  const path = args[0];
  const handler = args.at(-1);
  const method = METHOD_RE.exec(route.matchedText)?.[1]?.toUpperCase();
  if (args.length < 2 || !path || !handler || !method) return [];
  const handlerText = route.matchedText.slice(handler.start, handler.end);
  const startLine = route.startLine + newlines(route.matchedText.slice(0, handler.start));
  const endLine = startLine + newlines(handlerText);
  const guards = dedupe(
    args
      .slice(1, -1)
      .map((arg) => route.matchedText.slice(arg.start, arg.end))
      .filter((name) => DOTTED_NAME_RE.test(name))
      .concat(fileGuards),
  );
  return [
    {
      framework: "express",
      file: route.file,
      line: route.startLine,
      method,
      route: unquote(route.matchedText.slice(path.start, path.end)),
      guards,
      calls: calleesIn(handlerText, route.file, [startLine, endLine], calls),
      snippet: cutSnippet(handlerText),
    },
  ];
}

function middlewareByFile(matches: Match[]): Map<string, string[]> {
  const byFile = new Map<string, string[]>();
  for (const match of matches) {
    for (const arg of splitArguments(match.matchedText)) {
      const name = match.matchedText.slice(arg.start, arg.end);
      if (DOTTED_NAME_RE.test(name)) byFile.set(match.file, [...(byFile.get(match.file) ?? []), name]);
    }
  }
  return byFile;
}

function calleesIn(handler: string, file: string, [startLine, endLine]: [number, number], calls: Match[]): string[] {
  const inHandler = calls.filter(
    (call) =>
      call.file === file &&
      call.startLine >= startLine &&
      call.endLine <= endLine &&
      handler.includes(call.matchedText),
  );
  inHandler.sort(
    (a, b) => a.startLine - b.startLine || handler.indexOf(a.matchedText) - handler.indexOf(b.matchedText),
  );
  const callees: string[] = [];
  for (const call of inHandler) {
    const callee = CALLEE_RE.exec(call.matchedText)?.[1];
    if (callee) callees.push(callee);
  }
  return dedupe(callees);
}

function splitArguments(text: string): Span[] {
  const open = text.indexOf("(");
  if (open < 0) return [];
  const args: Span[] = [];
  let depth = 0;
  let quote: string | undefined;
  let lineComment = false;
  let blockComment = false;
  let start = open + 1;
  for (let i = open + 1; i < text.length; i++) {
    const char = text[i] as string;
    const next = text[i + 1];
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (char === "\\") {
        i++;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      i++;
    } else if (char === "/" && next === "*") {
      blockComment = true;
      i++;
    } else if (char === "'" || char === '"' || char === "`") {
      quote = char;
    } else if (char === "(" || char === "[" || char === "{") {
      depth++;
    } else if (char === ")" && depth === 0) {
      pushArgument(args, text, start, i);
      return args;
    } else if (char === ")" || char === "]" || char === "}") {
      depth--;
    } else if (char === "," && depth === 0) {
      pushArgument(args, text, start, i);
      start = i + 1;
    }
  }
  pushArgument(args, text, start, text.length);
  return args;
}

function pushArgument(args: Span[], text: string, from: number, to: number): void {
  while (from < to && /\s/.test(text[from] as string)) from++;
  while (to > from && /\s/.test(text[to - 1] as string)) to--;
  if (to > from) args.push({ start: from, end: to });
}

function unquote(path: string): string {
  const first = path[0];
  return (first === '"' || first === "'" || first === "`") && path.at(-1) === first ? path.slice(1, -1) : path;
}

function cutSnippet(text: string): string {
  const lines = text.split("\n");
  return lines.length <= MAX_SNIPPET_LINES ? text : lines.slice(0, MAX_SNIPPET_LINES).join("\n");
}

function newlines(text: string): number {
  return text.split("\n").length - 1;
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
