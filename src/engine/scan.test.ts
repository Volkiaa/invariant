import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvariantError } from "../errors";
import type { OpengrepRule } from "../types";
import { scan } from "./index";

const evalRule: OpengrepRule = {
  id: "no-eval",
  languages: ["javascript"],
  severity: "ERROR",
  message: "No eval",
  patterns: [{ pattern: "eval(...)" }],
};

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "invariant-scan-"));
}

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

describe("scan", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports the match of one rule in one file", async () => {
    const root = tempRoot();
    write(root, "app.js", 'const one = 1;\neval("2 + 2");\n');

    expect(await scan({ root, rules: [evalRule] })).toEqual([
      { ruleId: "no-eval", file: "app.js", startLine: 2, endLine: 2, matchedText: 'eval("2 + 2")', metavariables: {} },
    ]);
  });

  it("reads matchedText from the byte offsets, not from the reported lines", async () => {
    const root = tempRoot();
    write(root, "src/multi.js", 'const s = "é";\neval("a" +\n  "b");\n');

    expect(await scan({ root, rules: [evalRule] })).toEqual([
      {
        ruleId: "no-eval",
        file: "src/multi.js",
        startLine: 2,
        endLine: 3,
        matchedText: 'eval("a" +\n  "b")',
        metavariables: {},
      },
    ]);
  });

  it("sorts by file, then line, then rule id", async () => {
    const root = tempRoot();
    write(root, "two.js", "const two = 2;\neval(two);\n");
    write(root, "one.js", "eval(one);\n");

    const matches = await scan({
      root,
      rules: [
        { ...evalRule, id: "b-rule" },
        { ...evalRule, id: "a-rule" },
      ],
    });

    expect(matches.map((match) => `${match.file}:${match.startLine}:${match.ruleId}`)).toEqual([
      "one.js:1:a-rule",
      "one.js:1:b-rule",
      "two.js:2:a-rule",
      "two.js:2:b-rule",
    ]);
  });

  it("scans a file that git does not track", async () => {
    const root = tempRoot();
    write(root, "tracked.js", "eval(tracked);\n");
    write(root, "untracked.js", "eval(untracked);\n");
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "add", "tracked.js"]);
    execFileSync("git", ["-C", root, "-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "-qm", "init"]);

    const matches = await scan({ root, rules: [evalRule] });

    expect(matches.map((match) => match.file)).toEqual(["tracked.js", "untracked.js"]);
  });

  it("applies no built-in ignore, so only the exclude globs remove files", async () => {
    const root = tempRoot();
    write(root, "src/a.js", "eval(src);\n");
    write(root, "node_modules/d/e.js", "eval(vendor);\n");

    expect((await scan({ root, rules: [evalRule] })).map((match) => match.file)).toEqual([
      "node_modules/d/e.js",
      "src/a.js",
    ]);
    expect((await scan({ root, rules: [evalRule], exclude: ["node_modules/**"] })).map((match) => match.file)).toEqual([
      "src/a.js",
    ]);
  });

  it("excludes each glob", async () => {
    const root = tempRoot();
    write(root, "kept.js", "eval(kept);\n");
    write(root, "generated.js", "eval(generated);\n");

    const matches = await scan({ root, rules: [evalRule], exclude: ["generated.js"] });

    expect(matches.map((match) => match.file)).toEqual(["kept.js"]);
  });

  it("scans only the given files", async () => {
    const root = tempRoot();
    write(root, "one.js", "eval(one);\n");
    write(root, "two.js", "eval(two);\n");

    const matches = await scan({ root, rules: [evalRule], files: ["two.js"] });

    expect(matches.map((match) => match.file)).toEqual(["two.js"]);
  });

  it("excludes a file that is also given as a target", async () => {
    const root = tempRoot();
    write(root, "a.js", "eval(a);\n");
    write(root, "gen.js", "eval(gen);\n");

    const matches = await scan({ root, rules: [evalRule], files: ["a.js", "gen.js"], exclude: ["gen.js"] });

    expect(matches.map((match) => match.file)).toEqual(["a.js"]);
  });

  it("reports a match that a nosemgrep comment marks", async () => {
    const root = tempRoot();
    write(root, "app.js", "eval(one); // nosemgrep\n");

    expect((await scan({ root, rules: [evalRule] })).map((match) => match.file)).toEqual(["app.js"]);
  });

  it("scans a file that a .semgrepignore file lists", async () => {
    const root = tempRoot();
    write(root, ".semgrepignore", "hidden.js\n");
    write(root, "hidden.js", "eval(hidden);\n");

    expect((await scan({ root, rules: [evalRule] })).map((match) => match.file)).toEqual(["hidden.js"]);
  });

  it("scans a file whose name looks like an option", async () => {
    const root = tempRoot();
    write(root, "--version.js", "eval(odd);\n");

    const matches = await scan({ root, rules: [evalRule], files: ["--version.js"] });

    expect(matches.map((match) => match.file)).toEqual(["--version.js"]);
  });

  it("scans nothing when the given file list is empty", async () => {
    const root = tempRoot();
    write(root, "app.js", "eval(one);\n");

    expect(await scan({ root, rules: [evalRule], files: [] })).toEqual([]);
  });

  it("ignores the engine configuration in the environment", async () => {
    const root = tempRoot();
    write(root, "app.js", "eval(one);\n");
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "add", "app.js"]);
    execFileSync("git", ["-C", root, "-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "-qm", "init"]);
    vi.stubEnv("SEMGREP_BASELINE_COMMIT", "HEAD");

    const matches = await scan({ root, rules: [evalRule] });

    expect(matches.map((match) => match.file)).toEqual(["app.js"]);
  });

  it("throws with Opengrep's message when a rule is invalid", async () => {
    const root = tempRoot();
    write(root, "app.js", "eval(one);\n");
    const broken: OpengrepRule = { ...evalRule, id: "broken", patterns: [{ pattern: "eval(..." }] };

    await expect(scan({ root, rules: [broken] })).rejects.toThrow(InvariantError);
    await expect(scan({ root, rules: [broken] })).rejects.toThrow(/Rule parse error in rule broken/);
  });
});
