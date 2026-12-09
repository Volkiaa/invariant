import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../checker";
import { readBaseline } from "../checker/testing";
import { markerLocation, REPO_ROOT } from "../compilers/testing";
import { InvariantError } from "../errors";
import { loadProject, parseInvariant } from "../schema";
import { accept, acceptAll, reject } from "./index";

const CONFIG = `version: 1
exclude: ["node_modules/**"]
llm: { provider: anthropic, model: test, api_key_env: TEST_KEY }
`;

const ADMIN_GUARD = {
  id: "admin-guard",
  kind: "guard",
  language: "js",
  description: "Admin endpoints must check the admin role.",
  scope: ["src/routes/admin.js"],
  guard: { framework: "express", guard: "requireAdmin" },
};

const NO_DANGEROUS_CALL = {
  id: "no-dangerous-call",
  kind: "forbidden",
  language: "js",
  description: "child_process.exec must not be used.",
  scope: ["src/**"],
  forbidden: { call: "child_process.exec" },
};

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "invariant-review-"));
  cpSync(join(REPO_ROOT, "fixtures", "express-app"), root, {
    recursive: true,
    filter: (source) => !source.endsWith("expected.json"),
  });
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  writeFileSync(join(root, ".invariant", "config.yml"), CONFIG);
  writeFileSync(join(root, ".invariant", "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(root, ".invariant", "rejected.yml"), "[]\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeCandidate(candidate: { id: string }): void {
  mkdirSync(join(root, ".invariant", "candidates"), { recursive: true });
  writeFileSync(
    join(root, ".invariant", "candidates", `${candidate.id}.yml`),
    `${JSON.stringify(candidate, null, 2)}\n`,
  );
}

function candidateIds(): string[] {
  return readdirSync(join(root, ".invariant", "candidates")).sort();
}

function invariantIds(): string[] {
  return readdirSync(join(root, ".invariant", "invariants")).sort();
}

describe("accept", () => {
  it("moves the candidate to an invariant with block severity and baselines its outliers", async () => {
    writeCandidate(ADMIN_GUARD);

    await accept(root, "admin-guard");

    const file = ".invariant/invariants/admin-guard.yml";
    expect(parseInvariant(file, readFileSync(join(root, file), "utf8")).severity).toBe("block");
    expect(candidateIds()).toEqual([]);
    const marker = markerLocation(root, "ref:x1");
    expect(readBaseline(root).entries).toEqual([
      {
        invariant: "admin-guard",
        file: marker.file,
        line: marker.line,
        fingerprint: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      },
    ]);
    expect((await runCheck({ root })).result).toBe("pass");
  });

  it("fails for an unknown id and writes nothing", async () => {
    await expect(accept(root, "no-such-id")).rejects.toThrow(InvariantError);

    expect(invariantIds()).toEqual([]);
  });

  it("accept-all accepts every candidate", async () => {
    writeCandidate(NO_DANGEROUS_CALL);
    writeCandidate(ADMIN_GUARD);

    await acceptAll(root);

    expect(invariantIds()).toEqual(["admin-guard.yml", "no-dangerous-call.yml"]);
    expect(candidateIds()).toEqual([]);
    expect(readBaseline(root).entries.map((entry) => entry.invariant)).toEqual(["admin-guard", "no-dangerous-call"]);
    expect((await runCheck({ root })).result).toBe("pass");
  });
});

describe("reject", () => {
  it("deletes the candidate and records its canonical key", () => {
    writeCandidate(NO_DANGEROUS_CALL);

    reject(root, "no-dangerous-call");

    expect(candidateIds()).toEqual([]);
    const rejected = loadProject(root).rejected;
    expect(rejected).toHaveLength(1);
    expect({ id: rejected[0]?.id, kind: rejected[0]?.kind, key: rejected[0]?.key }).toEqual({
      id: "no-dangerous-call",
      kind: "forbidden",
      key: "sha256:02daae1f945bd9d9c92df7bd19a444714bc56ea8778bfe70870bae2745388981",
    });
    expect(rejected[0]?.rejected_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("deletes an existing invariant and its baseline entries", async () => {
    writeCandidate(ADMIN_GUARD);
    await accept(root, "admin-guard");
    const other = { invariant: "other-rule", file: "src/other.js", line: 3, fingerprint: "sha256:other" };
    writeFileSync(
      join(root, ".invariant", "baseline.json"),
      `${JSON.stringify({ version: 1, entries: [...readBaseline(root).entries, other] }, null, 2)}\n`,
    );

    reject(root, "admin-guard");

    expect(existsSync(join(root, ".invariant", "invariants", "admin-guard.yml"))).toBe(false);
    expect(readBaseline(root).entries).toEqual([other]);
    expect(loadProject(root).rejected.map((entry) => entry.id)).toEqual(["admin-guard"]);
  });

  it("fails for an unknown id and writes nothing", () => {
    expect(() => reject(root, "no-such-id")).toThrow(InvariantError);

    expect(loadProject(root).rejected).toEqual([]);
  });

  it("refuses an id that would escape the candidate directory", () => {
    expect(() => reject(root, "../../package.json")).toThrow(InvariantError);
  });
});
