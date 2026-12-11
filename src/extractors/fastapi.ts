import { scan } from "../engine";
import { InvariantError } from "../errors";
import type { HandlerFact, Invariant, Match, ModelFact, OpengrepRule, PartialFactIndex } from "../types";

const ROUTE_METHODS = "^(get|post|put|patch|delete)$";
const DOTTED_CALLEE = "^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$";

const HANDLER_RULE = "fastapi-handler";
const BODY_CALL_RULE = "fastapi-body-call";
const ROUTER_RULE = "fastapi-router";
const ALIAS_RULE = "fastapi-alias";
const MODEL_RULE = "fastapi-model";

const DECORATOR = /^@[A-Za-z_][\w.]*\.([A-Za-z_]\w*)\(\s*(["'])(.*?)\2/;
const DEF_LINE = /^\s*(?:async\s+)?def\s/;
const DEF_NAME = /(?:^|\n)[ \t]*(?:async[ \t]+)?def[ \t]+[A-Za-z_]\w*/;
const PREFIX = /prefix\s*=\s*(["'])(.*?)\1/;
const CLASS_NAME = /^\s*class\s+([A-Za-z_]\w*)/;
const FIELD = /^([ \t]+)([A-Za-z_]\w*)\s*:/;
const DEPENDS = /Depends\(\s*([A-Za-z_][\w.]*)\s*\)/g;
const ALIAS_ANNOTATION = /(?:^|,)\s*\*{0,2}[A-Za-z_]\w*\s*:\s*(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)\s*(?=[,=)]|$)/g;

const ALIAS_RULE_DEFINITION: OpengrepRule = {
  id: ALIAS_RULE,
  languages: ["python"],
  message: "A FastAPI dependency alias.",
  severity: "INFO",
  patterns: [
    { pattern: "$NAME = Annotated[..., Depends($GUARD), ...]" },
    { "metavariable-regex": { metavariable: "$GUARD", regex: DOTTED_CALLEE } },
  ],
};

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
  ALIAS_RULE_DEFINITION,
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
  const aliases = aliasesOf(matches.filter((match) => match.ruleId === ALIAS_RULE));
  const calls = bodyCalls(
    handlerMatches,
    matches.filter((match) => match.ruleId === BODY_CALL_RULE),
  );
  return {
    handlers: handlerMatches.map((match) => {
      const location = locationOf(match);
      return handlerFact(match, routers.get(match.file), calls.get(location) ?? new Set(), aliases);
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

/** The dependency aliases that the FastAPI guard invariants among `invariants` need; scans nothing when there is none. */
export async function guardAliases(
  invariants: Invariant[],
  root: string,
  exclude: string[],
): Promise<Map<string, string[]>> {
  const needed = invariants.some((invariant) => invariant.kind === "guard" && invariant.guard.framework === "fastapi");
  if (!needed) return new Map();
  return aliasesOf(await scan({ rules: [ALIAS_RULE_DEFINITION], root, exclude }));
}

/** The alias names that `guardAliases` maps to `guard`. */
export function aliasesForGuard(aliases: Map<string, string[]>, guard: string): string[] {
  return [...aliases].filter(([, guards]) => guards.includes(guard)).map(([name]) => name);
}

/** The dependency aliases of the scan, as `Name = Annotated[T, Depends(fn)]`: a name keeps only the guards that every definition of it uses. */
function aliasesOf(matches: Match[]): Map<string, string[]> {
  const definitions = new Map<string, { name: string; guards: Set<string> }>();
  for (const match of matches) {
    const name = match.metavariables.$NAME;
    const guard = match.metavariables.$GUARD;
    if (name === undefined || guard === undefined) continue;
    const key = `${match.file}:${match.startLine}:${match.endLine}:${match.matchedText}`;
    const definition = definitions.get(key) ?? { name, guards: new Set<string>() };
    definition.guards.add(guard);
    definitions.set(key, definition);
  }
  const aliases = new Map<string, string[]>();
  for (const { name, guards } of definitions.values()) {
    const previous = aliases.get(name);
    aliases.set(name, previous === undefined ? [...guards] : previous.filter((guard) => guards.has(guard)));
  }
  return aliases;
}

function handlerFact(
  match: Match,
  router: RouterFacts | undefined,
  calls: Set<string>,
  aliases: Map<string, string[]>,
): HandlerFact {
  const decorator = parseDecorator(match.matchedText, locationOf(match));
  const signature = signatureOf(match.matchedText, locationOf(match));
  const guards = [
    ...dependencies(signature.header),
    ...(router?.guards ?? []),
    ...aliasGuards(signature.parameters, aliases),
  ];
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

interface Signature {
  /** The decorator lines and the `def` line, up to and including the closing parenthesis of the parameters. */
  header: string;
  parameters: string;
}

function signatureOf(text: string, at: string): Signature {
  const def = DEF_NAME.exec(text);
  const open = text.indexOf("(", def?.index ?? 0);
  const close = matchingClose(text, open);
  if (close === -1) throw new InvariantError(`could not read the signature at ${at}`);
  return { header: text.slice(0, close), parameters: text.slice(open + 1, close) };
}

function matchingClose(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    index = literalEnd(text, index);
    const char = text[index];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** The last index of the string or comment that starts at `index`, or `index` itself. */
function literalEnd(text: string, index: number): number {
  const char = text[index];
  if (char === "#") {
    const end = text.indexOf("\n", index);
    return end === -1 ? text.length : end;
  }
  if (char !== '"' && char !== "'") return index;
  for (let cursor = index + 1; cursor < text.length; cursor += 1) {
    const inner = text[cursor];
    if (inner === "\\") cursor += 1;
    else if (inner === char) return cursor;
  }
  return text.length;
}

/** `text` without its `#` comments; string literals are kept. */
function withoutComments(text: string): string {
  let result = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' || char === "'") {
      const end = literalEnd(text, index);
      result += text.slice(index, end + 1);
      index = end;
    } else if (char === "#") {
      const end = text.indexOf("\n", index);
      result += " ";
      index = end === -1 ? text.length : end - 1;
    } else {
      result += char;
    }
  }
  return result;
}

function aliasGuards(parameters: string, aliases: Map<string, string[]>): string[] {
  const guards: string[] = [];
  for (const match of withoutComments(parameters).matchAll(ALIAS_ANNOTATION)) {
    const name = match[1];
    if (name !== undefined) guards.push(...(aliases.get(name) ?? []));
  }
  return guards;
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
