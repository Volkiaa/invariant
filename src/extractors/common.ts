import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareText } from "../baseline";
import { SINK_CATALOG } from "../compilers/catalog";
import { scan } from "../engine";
import {
  type CallFact,
  LANGUAGES,
  type Language,
  type Match,
  type OpengrepRule,
  type PartialFactIndex,
  SINK_CATALOG_IDS,
  type SinkCatalogId,
  type SinkFact,
} from "../types";

const ENGINE_LANGUAGES: Record<Language, string[]> = { js: ["javascript", "typescript"], python: ["python"] };
const DANGEROUS_CALLEES = new Set(["eval", "exec", "os.system", "pickle.loads", "yaml.load", "Function"]);
const SHELL_TRUE_PATTERN = /shell\s*=\s*True/;
const FIELD_PATTERN = /(?<=[A-Za-z_$][\w$]*\??\.)[A-Za-z_$][\w$]*(?![(\w$])/g;
const INDEXED_FIELD_PATTERN = /(?<=[A-Za-z_$][\w$]*\[\s*["'])[\w$]+(?=["']\s*\])/g;

interface SinkRule {
  catalog: SinkCatalogId;
  rule: OpengrepRule & { id: string };
}

const SINK_RULES: SinkRule[] = LANGUAGES.flatMap((language) =>
  SINK_CATALOG_IDS.map((catalog) => ({
    catalog,
    rule: {
      id: `sink.${language}.${catalog}`,
      languages: ENGINE_LANGUAGES[language],
      message: `Sink ${catalog}`,
      severity: "INFO",
      "pattern-either": SINK_CATALOG[language][catalog].map((pattern) => ({ pattern })),
    },
  })),
);

const CALL_RULES: OpengrepRule[] = LANGUAGES.map((language) => ({
  id: `call.${language}`,
  languages: ENGINE_LANGUAGES[language],
  message: "Call",
  severity: "INFO",
  pattern: "$CALLEE(...)",
}));

const SINK_RULES_BY_ID = new Map(SINK_RULES.map((sink) => [sink.rule.id, sink]));

/** For js and python: the calls of the sink catalog and the frequent or dangerous calls. */
export async function extract(root: string, exclude: string[]): Promise<PartialFactIndex> {
  const matches = await scan({ rules: [...SINK_RULES.map((sink) => sink.rule), ...CALL_RULES], root, exclude });
  const lines = lineReader(root);
  const sinks: SinkFact[] = [];
  const callMatches: Match[] = [];
  for (const match of matches) {
    const sink = SINK_RULES_BY_ID.get(match.ruleId);
    if (sink === undefined) {
      callMatches.push(match);
      continue;
    }
    const { callee, args } = splitCall(match.matchedText);
    sinks.push({
      catalog: sink.catalog,
      file: match.file,
      line: match.startLine,
      callee,
      fields: fieldNames(args),
      snippet: callSnippet(lines(match.file), match),
    });
  }
  return { sinks, calls: callFacts(callMatches) };
}

function lineReader(root: string): (file: string) => string[] {
  const cache = new Map<string, string[]>();
  return (file) => {
    let lines = cache.get(file);
    if (lines === undefined) {
      lines = readFileSync(join(root, file), "utf8").split("\n");
      cache.set(file, lines);
    }
    return lines;
  };
}

function splitCall(text: string): { callee: string; args: string } {
  const open = text.indexOf("(");
  // Python matches a decorator without arguments, `@require_admin`, as a call.
  if (open === -1) return { callee: text.trim(), args: "" };
  return { callee: callName(text.slice(0, open)), args: text.slice(open + 1, text.lastIndexOf(")")) };
}

// `$CALLEE(...)` binds a receiver call too, `Function("x")()` as `Function("x")`.
function callName(beforeParenthesis: string): string {
  return /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.exec(beforeParenthesis)?.[0] ?? beforeParenthesis.trim();
}

function fieldNames(args: string): string[] {
  const fields = [...(args.match(FIELD_PATTERN) ?? []), ...(args.match(INDEXED_FIELD_PATTERN) ?? [])];
  return [...new Set(fields)].sort(compareText);
}

function callSnippet(lines: string[], match: Match): string {
  return lines.slice(match.startLine - 1, match.endLine).join("\n");
}

function callFacts(matches: Match[]): CallFact[] {
  const calls = new Map<string, { count: number; files: Set<string>; dangerous: boolean }>();
  const places = new Set<string>();
  for (const match of matches) {
    const { callee, args } = splitCall(match.matchedText);
    // A chained call also matches as its own receiver, `res.status(403).end()` as `res.status(403)`.
    const place = `${match.file}\0${match.startLine}\0${callee}`;
    if (places.has(place)) continue;
    places.add(place);
    const call = calls.get(callee) ?? { count: 0, files: new Set<string>(), dangerous: false };
    call.count += 1;
    call.files.add(match.file);
    call.dangerous ||= isDangerousCall(callee, args);
    calls.set(callee, call);
  }
  return [...calls]
    .filter(([, call]) => call.count >= 2 || call.dangerous)
    .map(([callee, call]) => ({ callee, count: call.count, files: [...call.files].sort(compareText) }))
    .sort((a, b) => compareText(a.callee, b.callee));
}

function isDangerousCall(callee: string, args: string): boolean {
  if (DANGEROUS_CALLEES.has(callee) || callee.startsWith("child_process.")) return true;
  return callee.startsWith("subprocess.") && SHELL_TRUE_PATTERN.test(args);
}
