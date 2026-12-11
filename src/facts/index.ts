import { compareText } from "../baseline";
import { extract as extractCommon } from "../extractors/common";
import { detectFrameworks } from "../extractors/detect";
import { extract as extractDjango } from "../extractors/django";
import { extract as extractExpress } from "../extractors/express";
import { extract as extractFastapi } from "../extractors/fastapi";
import { extract as extractFastify } from "../extractors/fastify";
import { extract as extractNextjs } from "../extractors/nextjs";
import { loadProject } from "../schema";
import type { CallFact, FactIndex, Framework, HandlerFact, PartialFactIndex, SinkFact } from "../types";

const MAX_SNIPPET_LINES = 20;

type Extractor = (root: string, exclude: string[]) => Promise<PartialFactIndex>;

const EXTRACTORS: Record<Framework, Extractor> = {
  express: extractExpress,
  fastify: extractFastify,
  nextjs: extractNextjs,
  django: extractDjango,
  fastapi: extractFastapi,
};

/** Runs the extractors of the detected frameworks and merges their facts, sorted by file then line. */
export async function buildFactIndex(root: string): Promise<FactIndex> {
  const { config } = loadProject(root);
  const { frameworks, dependencyFiles } = detectFrameworks(root, config.exclude);
  if (frameworks.length === 0) process.stderr.write(noFrameworkWarning(dependencyFiles));
  const partials = await Promise.all([
    ...frameworks.map((framework) => EXTRACTORS[framework](root, config.exclude)),
    extractCommon(root, config.exclude),
  ]);
  return mergeFactIndexes(frameworks, partials);
}

function noFrameworkWarning(dependencyFiles: string[]): string {
  return `invariant: no framework found; dependency files read: ${dependencyFiles.join(", ") || "none"}\n`;
}

export function mergeFactIndexes(frameworks: Framework[], partials: PartialFactIndex[]): FactIndex {
  const handlers = sortByFileThenLine(
    partials
      .flatMap((partial) => partial.handlers ?? [])
      .map((handler) => ({
        ...handler,
        snippet: cutSnippet(handler.snippet),
      })),
  );
  const sinks = sortByFileThenLine(
    partials.flatMap((partial) => partial.sinks ?? []).map((sink) => ({ ...sink, snippet: cutSnippet(sink.snippet) })),
  );
  const models = sortByFileThenLine(partials.flatMap((partial) => partial.models ?? []));
  const calls = mergeCalls(partials.flatMap((partial) => partial.calls ?? []));
  return { version: 1, frameworks, handlers, sinks, models, calls };
}

/** A readable summary of the fact index: the counts, then one line per handler and per sink. */
export function formatFactIndex(index: FactIndex): string {
  const lines = [
    `Frameworks: ${index.frameworks.length === 0 ? "none" : index.frameworks.join(", ")}`,
    `Handlers: ${index.handlers.length}`,
    ...index.handlers.map(handlerLine),
    `Sinks: ${index.sinks.length}`,
    ...index.sinks.map(sinkLine),
    `Models: ${index.models.length}`,
    `Calls: ${index.calls.length}`,
  ];
  return `${lines.join("\n")}\n`;
}

function handlerLine(handler: HandlerFact): string {
  const guards = handler.guards.length === 0 ? "" : ` guards: ${handler.guards.join(", ")}`;
  return `  ${handler.file}:${handler.line} ${handler.method} ${handler.route ?? "-"}${guards}`;
}

function sinkLine(sink: SinkFact): string {
  const fields = sink.fields.length === 0 ? "" : ` fields: ${sink.fields.join(", ")}`;
  return `  ${sink.file}:${sink.line} ${sink.catalog} ${sink.callee}${fields}`;
}

function cutSnippet(snippet: string): string {
  const lines = snippet.split("\n");
  return lines.length <= MAX_SNIPPET_LINES ? snippet : lines.slice(0, MAX_SNIPPET_LINES).join("\n");
}

function sortByFileThenLine<T extends { file: string; line: number }>(facts: T[]): T[] {
  const unique = new Map<string, T>();
  for (const fact of facts) {
    const key = JSON.stringify(fact);
    if (!unique.has(key)) unique.set(key, fact);
  }
  return [...unique.values()].sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
}

function mergeCalls(calls: CallFact[]): CallFact[] {
  const byCallee = new Map<string, { count: number; files: Set<string> }>();
  for (const call of calls) {
    const entry = byCallee.get(call.callee) ?? { count: 0, files: new Set<string>() };
    entry.count += call.count;
    for (const file of call.files) entry.files.add(file);
    byCallee.set(call.callee, entry);
  }
  return [...byCallee.entries()]
    .map(([callee, entry]) => ({ callee, count: entry.count, files: [...entry.files].sort(compareText) }))
    .sort((a, b) => compareText(a.callee, b.callee));
}
