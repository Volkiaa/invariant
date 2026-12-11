import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REPO_ROOT } from "../compilers/testing";
import type { Baseline, Invariant } from "../types";

const CONFIG = `version: 1
exclude: []
llm: { provider: anthropic, model: test, api_key_env: TEST_KEY }
`;

interface ExpectedInvariant {
  invariant: Omit<Invariant, "severity"> & { severity?: Invariant["severity"] };
  expect: { targets: number; holding: number; outliers: string[] };
}

/** The invariants of fixtures/express-app/expected.json, with their expected support. */
export function expressInvariants(): { invariant: Invariant; expect: ExpectedInvariant["expect"] }[] {
  const root = join(REPO_ROOT, "fixtures", "express-app");
  const expected = readJson<{ invariants: ExpectedInvariant[] }>(join(root, "expected.json"));
  return expected.invariants.map((entry) => ({
    invariant: { severity: "block", ...entry.invariant } as Invariant,
    expect: entry.expect,
  }));
}

/** A temp copy of fixtures/express-app with `.invariant/` holding the 4 invariants of its expected.json. */
export function adoptExpressApp(): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-check-"));
  cpSync(join(REPO_ROOT, "fixtures", "express-app"), root, {
    recursive: true,
    filter: (source) => !source.endsWith("expected.json"),
  });
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  writeFileSync(join(root, ".invariant", "config.yml"), CONFIG);
  writeFileSync(join(root, ".invariant", "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(root, ".invariant", "rejected.yml"), "[]\n");
  for (const { invariant } of expressInvariants()) writeInvariant(root, invariant);
  return root;
}

/** A temp repo holding `files` and one FastAPI guard invariant in `.invariant/`. */
export function adoptFastapiApp(files: Record<string, string>, invariant: Invariant): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-check-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, dirname(name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  writeFileSync(join(root, ".invariant", "config.yml"), CONFIG);
  writeFileSync(join(root, ".invariant", "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(root, ".invariant", "rejected.yml"), "[]\n");
  writeInvariant(root, invariant);
  return root;
}

/** Writes one invariant file; JSON is valid YAML, so the tests need no YAML serializer. */
export function writeInvariant(root: string, invariant: Invariant): void {
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  writeFileSync(
    join(root, ".invariant", "invariants", `${invariant.id}.yml`),
    `${JSON.stringify(invariant, null, 2)}\n`,
  );
}

export function readBaseline(root: string): Baseline {
  return readJson<Baseline>(join(root, ".invariant", "baseline.json"));
}

function readJson<T>(file: string): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
