import { describe, expect, it } from "vitest";
import type { HandlerFact, PartialFactIndex, SinkFact } from "../types";
import { formatFactIndex, mergeFactIndexes } from "./index";

function handler(file: string, line: number, extra: Partial<HandlerFact> = {}): HandlerFact {
  return {
    framework: "express",
    file,
    line,
    method: "GET",
    route: "/",
    guards: [],
    calls: [],
    snippet: "line",
    ...extra,
  };
}

function sink(file: string, line: number, extra: Partial<SinkFact> = {}): SinkFact {
  return { catalog: "log", file, line, callee: "logger.info", fields: [], snippet: "line", ...extra };
}

describe("mergeFactIndexes", () => {
  it("sorts handlers, sinks and models by file then line and drops duplicates", () => {
    const partials: PartialFactIndex[] = [
      {
        handlers: [handler("src/b.js", 10), handler("src/a.js", 30)],
        sinks: [sink("src/z.js", 5), sink("src/y.js", 9)],
        models: [{ file: "src/models.py", line: 2, name: "User", fields: ["email"] }],
      },
      {
        handlers: [handler("src/a.js", 8), handler("src/a.js", 8), handler("src/a.js", 30)],
        sinks: [sink("src/y.js", 9)],
        models: [{ file: "src/models.py", line: 2, name: "User", fields: ["email"] }],
      },
    ];

    const index = mergeFactIndexes(["express"], partials);

    expect(index.version).toBe(1);
    expect(index.frameworks).toEqual(["express"]);
    expect(index.handlers.map((fact) => `${fact.file}:${fact.line}`)).toEqual([
      "src/a.js:8",
      "src/a.js:30",
      "src/b.js:10",
    ]);
    expect(index.sinks.map((fact) => `${fact.file}:${fact.line}`)).toEqual(["src/y.js:9", "src/z.js:5"]);
    expect(index.models.map((fact) => `${fact.file}:${fact.line}`)).toEqual(["src/models.py:2"]);
  });

  it("merges the calls of one callee and sorts them by callee", () => {
    const partials: PartialFactIndex[] = [
      { calls: [{ callee: "verifySignature", count: 1, files: ["src/b.js"] }] },
      {
        calls: [
          { callee: "verifySignature", count: 2, files: ["src/a.js", "src/b.js"] },
          { callee: "eval", count: 1, files: ["src/c.js"] },
        ],
      },
    ];

    expect(mergeFactIndexes(["express"], partials).calls).toEqual([
      { callee: "eval", count: 1, files: ["src/c.js"] },
      { callee: "verifySignature", count: 3, files: ["src/a.js", "src/b.js"] },
    ]);
  });

  it("cuts a snippet to 20 lines", () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");

    const [merged] = mergeFactIndexes(
      ["express"],
      [{ handlers: [handler("src/a.js", 1, { snippet: long })] }],
    ).handlers;

    expect(merged?.snippet.split("\n")).toEqual(long.split("\n").slice(0, 20));
    expect(merged?.snippet.split("\n")).toHaveLength(20);
  });
});

describe("formatFactIndex", () => {
  it("prints the counts and one line for each handler and sink", () => {
    const text = formatFactIndex({
      version: 1,
      frameworks: ["express", "django"],
      handlers: [
        handler("src/routes/admin.js", 8, { route: "/admin/users", guards: ["requireAdmin"] }),
        handler("src/views.py", 12, { framework: "django", method: "def", route: null }),
      ],
      sinks: [sink("src/routes/users.js", 15, { fields: ["email"] })],
      models: [],
      calls: [],
    });

    expect(text).toBe(
      [
        "Frameworks: express, django",
        "Handlers: 2",
        "  src/routes/admin.js:8 GET /admin/users guards: requireAdmin",
        "  src/views.py:12 def -",
        "Sinks: 1",
        "  src/routes/users.js:15 log logger.info fields: email",
        "Models: 0",
        "Calls: 0",
        "",
      ].join("\n"),
    );
  });
});
