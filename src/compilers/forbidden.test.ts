import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Invariant, Language } from "../types";
import { fixtureInvariant, markerLocation, REPO_ROOT, runCompiled } from "./testing";

const FIXTURES = ["django-app", "express-app", "fastapi-app", "fastify-app", "nextjs-app"] as const;

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-forbidden-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixtureCopy(fixture: string): string {
  const root = tempRoot();
  cpSync(join(REPO_ROOT, "fixtures", fixture), root, {
    recursive: true,
    filter: (source) => !source.endsWith("expected.json"),
  });
  return root;
}

function forbiddenInvariant(language: Language, call: string): Invariant {
  return {
    id: "no-dangerous-call",
    kind: "forbidden",
    language,
    description: "A dangerous call must not be used.",
    scope: ["**"],
    severity: "block",
    forbidden: { call },
  };
}

async function runSample(language: Language, call: string, source: string) {
  const root = tempRoot();
  writeFileSync(join(root, language === "js" ? "sample.js" : "sample.py"), source);
  return runCompiled(forbiddenInvariant(language, call), root);
}

describe("compileForbidden", () => {
  it.each(FIXTURES)("matches the targets and the marker violation of %s", async (fixture) => {
    const { invariant, expect: expected } = fixtureInvariant(fixture, "forbidden");
    const root = fixtureCopy(fixture);
    const { targets, violations } = await runCompiled(invariant, root);
    const marker = markerLocation(root, "ref:x4");

    expect(targets).toHaveLength(expected.targets);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: marker.file, startLine: marker.line });
  });

  it("counts an empty file in scope as a target", async () => {
    const root = tempRoot();
    writeFileSync(join(root, "empty.js"), "");

    const { targets, violations } = await runCompiled(forbiddenInvariant("js", "child_process.exec"), root);

    expect(targets).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  const jsSamples = [
    { name: "a dotted call", call: "child_process.exec", source: 'child_process.exec("x");\n', line: 1 },
    {
      name: "a require namespace",
      call: "child_process.exec",
      source: 'const cp = require("child_process");\ncp.exec("x");\n',
      line: 2,
    },
    {
      name: "a destructured require",
      call: "child_process.exec",
      source: 'const { exec } = require("child_process");\nexec("x");\n',
      line: 2,
    },
    {
      name: "a named import",
      call: "child_process.exec",
      source: 'import { exec } from "child_process";\nexec("x");\n',
      line: 2,
    },
    {
      name: "a namespace import of the node: module",
      call: "child_process.exec",
      source: 'import * as cp from "node:child_process";\ncp.exec("x");\n',
      line: 2,
    },
    {
      name: "a default import of the node: module",
      call: "child_process.exec",
      source: 'import cp from "node:child_process";\ncp.exec("x");\n',
      line: 2,
    },
    { name: "an undotted call", call: "eval", source: 'eval("x");\n', line: 1 },
  ];

  it.each(jsSamples)("flags $name", async ({ call, source, line }) => {
    const { violations } = await runSample("js", call, source);

    expect(violations.map((violation) => violation.startLine)).toEqual([line]);
  });

  it("does not flag a local function that is not imported", async () => {
    const { violations } = await runSample("js", "child_process.exec", 'function exec(x) { return x; }\nexec("x");\n');

    expect(violations).toEqual([]);
  });

  const pythonSamples = [
    { name: "a dotted call", call: "os.system", source: 'import os\nos.system("x")\n', line: 2 },
    { name: "a from import", call: "os.system", source: 'from os import system\nsystem("x")\n', line: 2 },
    { name: "a namespace import", call: "os.system", source: 'import os as o\no.system("x")\n', line: 2 },
  ];

  it.each(pythonSamples)("flags $name", async ({ call, source, line }) => {
    const { violations } = await runSample("python", call, source);

    expect(violations.map((violation) => violation.startLine)).toEqual([line]);
  });
});
