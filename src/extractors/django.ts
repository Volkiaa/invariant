import { scan } from "../engine";
import type { HandlerFact, Match, ModelFact, OpengrepRule, PartialFactIndex } from "../types";

const HANDLER_RULE_ID = "django-handler";
const MODEL_RULE_ID = "django-model";
const MAX_SNIPPET_LINES = 20;

const RULE_PACK: OpengrepRule[] = [
  {
    id: HANDLER_RULE_ID,
    languages: ["python"],
    severity: "INFO",
    message: "django handler",
    patterns: [
      { pattern: "def $HANDLER($FIRST, $...ARGS):\n  ..." },
      { "metavariable-regex": { metavariable: "$FIRST", regex: "^request$" } },
    ],
  },
  {
    id: MODEL_RULE_ID,
    languages: ["python"],
    severity: "INFO",
    message: "django model",
    patterns: [{ pattern: "class $NAME(models.Model):\n  ..." }],
  },
];

const DEF_LINE = /^\s*def\s/;
const DECORATOR = /^\s*@([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/;
const CALL = /\b([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(/g;
const CALL_KEYWORDS = new Set(["if", "for", "while", "with", "return", "lambda", "def", "class", "yield", "assert"]);
const FIELD = /^\s+([A-Za-z_]\w*)\s*=\s*models\.[A-Za-z_]\w*\(/;
const MODEL_NAME = /^class\s+([A-Za-z_]\w*)/;
const FIXED_METHODS: Record<string, string> = { require_GET: "GET", require_POST: "POST" };

interface Decorator {
  name: string;
  text: string;
}

export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: RULE_PACK, root, exclude });
  return {
    handlers: matches.filter((match) => match.ruleId === HANDLER_RULE_ID).map(handlerFact),
    models: matches.filter((match) => match.ruleId === MODEL_RULE_ID).map(modelFact),
  };
}

function handlerFact(match: Match): HandlerFact {
  const lines = match.matchedText.split("\n");
  const defIndex = lines.findIndex((line) => DEF_LINE.test(line));
  const decorators = decoratorsOf(lines.slice(0, defIndex));
  const calls = callees(lines.slice(defIndex + 1).join("\n"));
  return {
    framework: "django",
    file: match.file,
    line: match.startLine,
    method: methodOf(decorators),
    route: null,
    guards: unique([...decorators.map((decorator) => decorator.name), ...calls]),
    calls,
    snippet: lines.slice(0, MAX_SNIPPET_LINES).join("\n"),
  };
}

function modelFact(match: Match): ModelFact {
  const [className = ""] = match.matchedText.match(MODEL_NAME)?.slice(1) ?? [];
  const body = match.matchedText
    .split("\n")
    .slice(1)
    .filter((line) => line.trim() !== "");
  const indent = Math.min(...body.map(indentOf));
  const fields = body.filter((line) => indentOf(line) === indent).flatMap((line) => FIELD.exec(line)?.[1] ?? []);
  return { file: match.file, line: match.startLine, name: className, fields: unique(fields) };
}

function indentOf(line: string): number {
  const [leading = ""] = line.match(/^\s*/) ?? [];
  return leading.length;
}

function decoratorsOf(lines: string[]): Decorator[] {
  const decorators: Decorator[] = [];
  for (const line of lines) {
    const name = DECORATOR.exec(line)?.[1];
    if (name !== undefined) {
      decorators.push({ name, text: line });
    } else if (decorators.length > 0) {
      const last = decorators.at(-1);
      if (last !== undefined) last.text += `\n${line}`;
    }
  }
  return decorators;
}

function methodOf(decorators: Decorator[]): string {
  const methods = decorators.flatMap((decorator) => {
    const fixed = FIXED_METHODS[decorator.name];
    if (fixed !== undefined) return [fixed];
    if (decorator.name !== "require_http_methods") return [];
    return quotedMethods(decorator.text);
  });
  return unique(methods).join(", ") || "ANY";
}

function quotedMethods(text: string): string[] {
  return [...text.matchAll(/["']([A-Za-z]+)["']/g)].flatMap((match) => match[1]?.toUpperCase() ?? []);
}

function callees(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(CALL)) {
    const callee = match[1];
    if (callee !== undefined && !CALL_KEYWORDS.has(callee)) found.push(callee);
  }
  return unique(found);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
