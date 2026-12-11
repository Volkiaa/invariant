import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Baseline, BaselineEntry, Match, Severity, Violation } from "../types";
import { classify, fingerprintMatches, updateBaseline, writeBaseline } from "./index";

type Unclassified = Omit<Violation, "baselined">;

function match(overrides: Partial<Match> = {}): Match {
  return {
    ruleId: "admin-guard",
    file: "src/routes/admin.js",
    startLine: 4,
    endLine: 6,
    matchedText: 'router.get("/admin",\n    requireAdmin,\n    handler)',
    metavariables: {},
    ...overrides,
  };
}

function violation(overrides: Partial<Unclassified> = {}): Unclassified {
  return {
    invariant: "admin-guard",
    file: "src/routes/admin.js",
    line: 12,
    fingerprint: "sha256:aa",
    severity: "block" as Severity,
    ...overrides,
  };
}

function entry(overrides: Partial<BaselineEntry> = {}): BaselineEntry {
  return { invariant: "admin-guard", file: "src/routes/admin.js", line: 12, fingerprint: "sha256:aa", ...overrides };
}

const scratchDirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "invariant-baseline-"));
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("fingerprintMatches", () => {
  it("hashes the id, file, normalized matched text and position", () => {
    const [first] = fingerprintMatches("admin-guard", [match()]);
    expect(first?.fingerprint).toBe("sha256:f547abce0e5250b843d8208b22f4f6ec9dc7b7596e03274c77323f68d95b4b86");
  });

  it("numbers identical matches in file order regardless of input order", () => {
    const later = match({ startLine: 9 });
    const earlier = match({ startLine: 4 });
    const results = fingerprintMatches("admin-guard", [later, earlier]);
    expect(results.map((result) => result.match.startLine)).toEqual([4, 9]);
    expect(results.map((result) => result.fingerprint)).toEqual([
      "sha256:f547abce0e5250b843d8208b22f4f6ec9dc7b7596e03274c77323f68d95b4b86",
      "sha256:eb2363d5b89e5325ebdc283fbd85b87004d50c23a822e5303d5612587dc17e7c",
    ]);
  });

  it("ignores the line of a match", () => {
    const [moved] = fingerprintMatches("admin-guard", [match({ startLine: 7 })]);
    const [original] = fingerprintMatches("admin-guard", [match({ startLine: 4 })]);
    expect(moved?.fingerprint).toBe(original?.fingerprint);
  });

  it("ignores changes to indentation and whitespace runs", () => {
    const [reindented] = fingerprintMatches("admin-guard", [
      match({ matchedText: 'router.get("/admin",\n\t\trequireAdmin,   handler)' }),
    ]);
    const [original] = fingerprintMatches("admin-guard", [match()]);
    expect(reindented?.fingerprint).toBe(original?.fingerprint);
  });
});

describe("classify", () => {
  it("marks a violation that the baseline holds", () => {
    const result = classify([violation()], { version: 1, entries: [entry()] }, { ids: ["admin-guard"] });
    expect(result.baselined).toEqual([{ ...violation(), baselined: true }]);
    expect(result.new).toEqual([]);
  });

  it("keeps a violation with an unknown fingerprint as new", () => {
    const result = classify(
      [violation()],
      { version: 1, entries: [entry({ fingerprint: "sha256:bb" })] },
      { ids: ["admin-guard"] },
    );
    expect(result.new).toEqual([{ ...violation(), baselined: false }]);
    expect(result.baselined).toEqual([]);
  });

  it("resolves a baseline entry with no current violation of a scanned invariant", () => {
    const result = classify([], { version: 1, entries: [entry()] }, { ids: ["admin-guard"] });
    expect(result.resolved).toEqual([
      { invariant: "admin-guard", file: "src/routes/admin.js", fingerprint: "sha256:aa" },
    ]);
  });

  it("does not resolve an entry of an invariant that was not scanned", () => {
    const result = classify([], { version: 1, entries: [entry()] }, { ids: ["no-dangerous-call"] });
    expect(result.resolved).toEqual([]);
  });

  it("resolves only entries in the scanned files", () => {
    const baseline = {
      version: 1 as const,
      entries: [entry(), entry({ file: "src/routes/users.js", fingerprint: "sha256:cc" })],
    };
    const result = classify([], baseline, { ids: ["admin-guard"], files: ["src/routes/users.js"] });
    expect(result.resolved).toEqual([
      { invariant: "admin-guard", file: "src/routes/users.js", fingerprint: "sha256:cc" },
    ]);
  });

  it("does not resolve an entry that still has a violation", () => {
    const result = classify([violation()], { version: 1, entries: [entry()] }, { ids: ["admin-guard"] });
    expect(result.resolved).toEqual([]);
  });
});

describe("updateBaseline", () => {
  it("replaces the entries of the given ids and keeps the others", () => {
    const baseline: Baseline = {
      version: 1,
      entries: [
        entry({ fingerprint: "sha256:old" }),
        entry({ invariant: "no-dangerous-call", fingerprint: "sha256:dd" }),
      ],
    };
    const updated = updateBaseline(baseline, ["admin-guard"], [violation({ fingerprint: "sha256:new" })]);
    expect(updated).toEqual({
      version: 1,
      entries: [
        { invariant: "admin-guard", file: "src/routes/admin.js", line: 12, fingerprint: "sha256:new" },
        { invariant: "no-dangerous-call", file: "src/routes/admin.js", line: 12, fingerprint: "sha256:dd" },
      ],
    });
  });

  it("sorts by invariant, then file, then fingerprint", () => {
    const baseline: Baseline = {
      version: 1,
      entries: [
        entry({ invariant: "b-guard", file: "src/b.js", fingerprint: "sha256:bb" }),
        entry({ invariant: "a-guard", file: "src/z.js", fingerprint: "sha256:01" }),
        entry({ invariant: "a-guard", file: "src/a.js", fingerprint: "sha256:99" }),
        entry({ invariant: "a-guard", file: "src/a.js", fingerprint: "sha256:11" }),
      ],
    };
    const updated = updateBaseline(baseline, [], []);
    expect(updated.entries.map((item) => [item.invariant, item.file, item.fingerprint])).toEqual([
      ["a-guard", "src/a.js", "sha256:11"],
      ["a-guard", "src/a.js", "sha256:99"],
      ["a-guard", "src/z.js", "sha256:01"],
      ["b-guard", "src/b.js", "sha256:bb"],
    ]);
  });
});

describe("writeBaseline", () => {
  it("writes sorted JSON with 2-space indent and a final newline", () => {
    const root = scratch();
    writeBaseline(root, {
      version: 1,
      entries: [entry({ invariant: "no-dangerous-call", fingerprint: "sha256:dd" }), entry()],
    });
    expect(readFileSync(join(root, ".invariant/baseline.json"), "utf8")).toBe(`{
  "version": 1,
  "entries": [
    {
      "invariant": "admin-guard",
      "file": "src/routes/admin.js",
      "line": 12,
      "fingerprint": "sha256:aa"
    },
    {
      "invariant": "no-dangerous-call",
      "file": "src/routes/admin.js",
      "line": 12,
      "fingerprint": "sha256:dd"
    }
  ]
}
`);
  });

  it("writes byte-identical files on a second write", () => {
    const root = scratch();
    const baseline: Baseline = { version: 1, entries: [entry({ fingerprint: "sha256:bb" }), entry()] };
    writeBaseline(root, baseline);
    const first = readFileSync(join(root, ".invariant/baseline.json"), "utf8");
    writeBaseline(root, baseline);
    expect(readFileSync(join(root, ".invariant/baseline.json"), "utf8")).toBe(first);
  });
});
