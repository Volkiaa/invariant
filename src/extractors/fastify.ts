import { compareText } from "../baseline";
import { scan } from "../engine";
import type { HandlerFact, Match, OpengrepRule, PartialFactIndex } from "../types";

const LANGUAGE = ["javascript", "typescript"];

const HTTP_METHODS = "^(get|post|put|patch|delete|head|options|all)$";
const IDENTIFIER = "^[A-Za-z_$][A-Za-z0-9_$]*$";
const QUOTED_PATH = "^[\"'`]/";
const GUARD_HOOKS = ["preHandler", "onRequest"];
const GUARD_HOOK_EVENT = `^["'](${GUARD_HOOKS.join("|")})["']$`;

const RULE_PACK: OpengrepRule[] = [
  {
    id: "fastify.handler",
    message: "A fastify route registration",
    severity: "INFO",
    languages: LANGUAGE,
    patterns: [
      { pattern: "$APP.$METHOD($PATH, ...)" },
      { "metavariable-regex": { metavariable: "$METHOD", regex: HTTP_METHODS } },
      { "metavariable-regex": { metavariable: "$APP", regex: IDENTIFIER } },
      { "metavariable-regex": { metavariable: "$PATH", regex: QUOTED_PATH } },
    ],
  },
  {
    id: "fastify.route",
    message: "A fastify route object",
    severity: "INFO",
    languages: LANGUAGE,
    patterns: [
      { pattern: "$APP.route($OPTIONS)" },
      { "metavariable-regex": { metavariable: "$APP", regex: IDENTIFIER } },
    ],
  },
  {
    id: "fastify.add-hook",
    message: "A fastify hook",
    severity: "INFO",
    languages: LANGUAGE,
    patterns: [
      { pattern: "$APP.addHook($EVENT, ...)" },
      { "metavariable-regex": { metavariable: "$APP", regex: IDENTIFIER } },
      { "metavariable-regex": { metavariable: "$EVENT", regex: GUARD_HOOK_EVENT } },
    ],
  },
];

const RULE = { handler: "fastify.handler", route: "fastify.route", addHook: "fastify.add-hook" } as const;

const DOTTED_CALL = /\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)\s*\(/g;
const NAMED_VALUE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const FUNCTION = /^(?:async\s+)?(?:function\b|\(|[A-Za-z_$][\w$]*\s*=>)/;

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current = "";
  const stack: string[] = [];
  let quote: string | undefined;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quote) {
      current += char;
      if (char === "\\") {
        current += text[i + 1] ?? "";
        i += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char in CLOSERS) {
      stack.push(CLOSERS[char] as string);
    } else if (char === stack.at(-1)) {
      stack.pop();
    } else if (char === separator && stack.length === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

function callArguments(text: string): string[] {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open === -1 || close <= open) return [];
  return splitTopLevel(text.slice(open + 1, close), ",")
    .map((argument) => argument.trim())
    .filter((argument) => argument.length > 0);
}

function objectEntries(text: string): [string, string][] {
  const body = text.trim();
  if (!body.startsWith("{") || !body.endsWith("}")) return [];
  return splitTopLevel(body.slice(1, -1), ",").flatMap((entry) => {
    const [key = "", ...value] = splitTopLevel(entry, ":");
    const name = key.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (name.length === 0) return [];
    return [[name, value.length === 0 ? name : value.join(":").trim()] as [string, string]];
  });
}

function stringLiteral(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  return /^(["'`])(.*)\1$/s.exec(text.trim())?.[2];
}

function namedValue(text: string | undefined): string | undefined {
  const trimmed = text?.trim();
  return trimmed !== undefined && NAMED_VALUE.test(trimmed) ? trimmed : undefined;
}

function handlerValue(text: string | undefined): string | undefined {
  const trimmed = text?.trim();
  if (trimmed === undefined) return undefined;
  return namedValue(trimmed) ?? (FUNCTION.test(trimmed) ? trimmed : undefined);
}

function guardNames(value: string | undefined): string[] {
  if (value === undefined) return [];
  const trimmed = value.trim();
  if (!trimmed.startsWith("[")) {
    const name = namedValue(trimmed);
    return name === undefined ? [] : [name];
  }
  return splitTopLevel(trimmed.slice(1, -1), ",").flatMap(guardNames);
}

function guardsOf(entries: [string, string][]): string[] {
  return unique(entries.flatMap(([key, value]) => (GUARD_HOOKS.includes(key) ? guardNames(value) : [])));
}

function dottedCalls(text: string): string[] {
  return unique([...text.matchAll(DOTTED_CALL)].flatMap((match) => (match[1] === undefined ? [] : [match[1]])));
}

function unique(names: string[]): string[] {
  return [...new Set(names)];
}

function handlerFact(options: {
  match: Match;
  method: string;
  route: string;
  handler: string;
  guards: string[];
}): HandlerFact {
  return {
    framework: "fastify",
    file: options.match.file,
    line: options.match.startLine,
    method: options.method,
    route: options.route,
    guards: options.guards,
    calls: dottedCalls(options.handler),
    snippet: options.match.matchedText,
  };
}

function methodHandlers(match: Match, fileGuards: string[]): HandlerFact[] {
  const method = /^[A-Za-z_$][\w$]*\.([A-Za-z]+)\s*\(/.exec(match.matchedText)?.[1];
  const [path, ...rest] = callArguments(match.matchedText);
  const route = stringLiteral(path);
  const handler = handlerValue(rest.at(-1));
  if (method === undefined || route === undefined || handler === undefined) return [];
  const guards = unique([...guardsOf(objectEntries(rest[0] as string)), ...fileGuards]);
  return [handlerFact({ match, method: method.toUpperCase(), route, handler, guards })];
}

function routeObjectHandlers(match: Match, fileGuards: string[]): HandlerFact[] {
  const entries = objectEntries(callArguments(match.matchedText)[0] ?? "");
  const route = stringLiteral(entries.find(([key]) => key === "url" || key === "path")?.[1]);
  const handler = handlerValue(entries.find(([key]) => key === "handler")?.[1]);
  if (route === undefined || handler === undefined) return [];
  const methods = routeObjectMethods(entries.find(([key]) => key === "method")?.[1]);
  const guards = unique([...guardsOf(entries), ...fileGuards]);
  return methods.map((method) => handlerFact({ match, method, route, handler, guards }));
}

function routeObjectMethods(value: string | undefined): string[] {
  if (value === undefined) return [];
  const list = value.trim().startsWith("[") ? splitTopLevel(value.trim().slice(1, -1), ",") : [value];
  return unique(
    list.flatMap((entry) => {
      const method = stringLiteral(entry);
      return method === undefined ? [] : [method.toUpperCase()];
    }),
  );
}

function hookGuards(match: Match): string[] {
  const [, guard] = callArguments(match.matchedText);
  return guardNames(guard);
}

export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: RULE_PACK, root, exclude });
  const fileGuards = new Map<string, string[]>();
  for (const match of matches.filter((candidate) => candidate.ruleId === RULE.addHook)) {
    fileGuards.set(match.file, unique([...(fileGuards.get(match.file) ?? []), ...hookGuards(match)]));
  }
  const handlers = matches.flatMap((match) => {
    const guards = fileGuards.get(match.file) ?? [];
    if (match.ruleId === RULE.handler) return methodHandlers(match, guards);
    if (match.ruleId === RULE.route) return routeObjectHandlers(match, guards);
    return [];
  });
  return { handlers: sortHandlers(handlers) };
}

function sortHandlers(handlers: HandlerFact[]): HandlerFact[] {
  return [...handlers].sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
}
