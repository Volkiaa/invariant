import { scan } from "../engine";
import { InvariantError } from "../errors";
import type { HandlerFact, Match, ModelFact, OpengrepRule, PartialFactIndex } from "../types";

const ROUTE_METHODS = "^(get|post|put|patch|delete)$";
const DOTTED_CALLEE = "^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$";

const HANDLER_RULE = "fastapi-handler";
const BODY_CALL_RULE = "fastapi-body-call";
const ROUTER_RULE = "fastapi-router";
const MODEL_RULE = "fastapi-model";

const DECORATOR = /^@[A-Za-z_][\w.]*\.([A-Za-z_]\w*)\(\s*(["'])(.*?)\2/;
const DEF_LINE = /^\s*(?:async\s+)?def\s/;
const PREFIX = /prefix\s*=\s*(["'])(.*?)\1/;
const CLASS_NAME = /^\s*class\s+([A-Za-z_]\w*)/;
const FIELD = /^([ \t]+)([A-Za-z_]\w*)\s*:/;
const DEPENDS = /Depends\(\s*([A-Za-z_][\w.]*)\s*\)/g;

const RULE_PACK: OpengrepRule[] = [
  {
    id: HANDLER_RULE,
    languages: ["python"],
    message: "A FastAPI handler decorated with a route method.",
    severity: "INFO",
    patterns: [
      { pattern: "@$ROUTER.$METHOD($PATH, ...)\ndef $HANDLER(...):\n  ..." },
      { "metavariable-regex": { metavariable: "$METHOD", regex: ROUTE_METHODS } },
      { "metavariable-regex": { metavariable: "$PATH", regex: "^[\"']" } },
    ],
  },
  {
    id: BODY_CALL_RULE,
    languages: ["python"],
    message: "A call in the body of a FastAPI handler.",
    severity: "INFO",
    patterns: [
      { "pattern-inside": "@$ROUTER.$METHOD(...)\ndef $HANDLER(...):\n  ..." },
      { "pattern-inside": "$CALLEE(...)" },
      { pattern: "$CALLEE" },
      { "metavariable-regex": { metavariable: "$METHOD", regex: ROUTE_METHODS } },
      { "metavariable-regex": { metavariable: "$CALLEE", regex: DOTTED_CALLEE } },
    ],
  },
  { id: ROUTER_RULE, languages: ["python"], message: "A FastAPI router.", severity: "INFO", pattern: "APIRouter(...)" },
  {
    id: MODEL_RULE,
    languages: ["python"],
    message: "A Pydantic model.",
    severity: "INFO",
    pattern: "class $MODEL(BaseModel):\n  ...",
  },
];

interface RouterFacts {
  prefix: string;
  guards: string[];
}

/** Extracts the FastAPI handlers and Pydantic models of the Python files under `root`. */
export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: RULE_PACK, root, exclude });
  const handlerMatches = matches.filter((match) => match.ruleId === HANDLER_RULE);
  const routers = firstRouterByFile(matches.filter((match) => match.ruleId === ROUTER_RULE));
  const calls = bodyCalls(
    handlerMatches,
    matches.filter((match) => match.ruleId === BODY_CALL_RULE),
  );
  return {
    handlers: handlerMatches.map((match) => {
      const location = locationOf(match);
      return handlerFact(match, routers.get(match.file), calls.get(location) ?? new Set());
    }),
    models: matches.filter((match) => match.ruleId === MODEL_RULE).map(modelFact),
  };
}

function firstRouterByFile(matches: Match[]): Map<string, RouterFacts> {
  const routers = new Map<string, RouterFacts>();
  for (const match of matches) {
    if (!routers.has(match.file)) {
      routers.set(match.file, {
        prefix: PREFIX.exec(match.matchedText)?.[2] ?? "",
        guards: dependencies(match.matchedText),
      });
    }
  }
  return routers;
}

/** The callees of each handler, keyed by its location, deduplicated and in source order. */
function bodyCalls(handlerMatches: Match[], callMatches: Match[]): Map<string, Set<string>> {
  const calls = new Map<string, Set<string>>();
  const handlerAtLine = new Map<string, string>();
  for (const handler of handlerMatches) {
    const location = locationOf(handler);
    const callees = new Set<string>();
    calls.set(location, callees);
    const firstBodyLine = handler.startLine + headerLineCount(handler.matchedText);
    for (let line = firstBodyLine; line <= handler.endLine; line += 1) {
      handlerAtLine.set(`${handler.file}:${line}`, location);
    }
  }
  for (const call of callMatches) {
    const location = handlerAtLine.get(locationOf(call));
    const callees = location === undefined ? undefined : calls.get(location);
    if (callees === undefined || call.matchedText === "Depends") continue;
    callees.add(call.matchedText);
  }
  return calls;
}

function headerLineCount(text: string): number {
  return text.split("\n").findIndex((line) => DEF_LINE.test(line)) + 1;
}

function handlerFact(match: Match, router: RouterFacts | undefined, calls: Set<string>): HandlerFact {
  const decorator = parseDecorator(match.matchedText, locationOf(match));
  const guards = [...dependencies(match.matchedText), ...(router?.guards ?? []), ...calls];
  return {
    framework: "fastapi",
    file: match.file,
    line: match.startLine,
    method: decorator.method,
    route: router === undefined ? decorator.route : withPrefix(router.prefix, decorator.route),
    guards: [...new Set(guards)],
    calls: [...calls],
    snippet: match.matchedText,
  };
}

function parseDecorator(text: string, at: string): { method: string; route: string } {
  const match = DECORATOR.exec(text);
  if (match?.[1] === undefined || match[3] === undefined) {
    throw new InvariantError(`could not read the route decorator at ${at}`);
  }
  return { method: match[1].toUpperCase(), route: match[3] };
}

function withPrefix(prefix: string, route: string): string {
  if (prefix === "") return route;
  const base = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return `${base}${route.startsWith("/") ? route : `/${route}`}`;
}

function dependencies(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(DEPENDS)) {
    const name = match[1];
    if (name !== undefined) names.push(name);
  }
  return names;
}

function modelFact(match: Match): ModelFact {
  const lines = match.matchedText.split("\n");
  const name = CLASS_NAME.exec(lines[0] ?? "")?.[1];
  if (name === undefined) throw new InvariantError(`could not read the model name at ${locationOf(match)}`);
  const body = lines.slice(1).filter((line) => line.trim() !== "");
  const indent = /^([ \t]+)\S/.exec(body[0] ?? "")?.[1] ?? "";
  const fields = body.flatMap((line) => {
    const field = FIELD.exec(line);
    return field !== null && field[1] === indent && field[2] !== undefined ? [field[2]] : [];
  });
  return { file: match.file, line: match.startLine, name, fields };
}

function locationOf(match: Match): string {
  return `${match.file}:${match.startLine}`;
}
