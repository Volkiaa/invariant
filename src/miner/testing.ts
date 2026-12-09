import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT } from "../compilers/testing";
import type { Framework, Invariant, Language } from "../types";

export interface ExpectedEntry {
  invariant: Invariant;
  expect: { targets: number; holding: number; outliers: string[] };
}

export interface ExpectedFixture {
  framework: Framework;
  language: Language;
  invariants: ExpectedEntry[];
}

export function expectedFixture(name: string): ExpectedFixture {
  const file = join(REPO_ROOT, "fixtures", name, "expected.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ExpectedFixture;
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** A temp copy of fixtures/express-app whose config.yml points the LLM at `llmUrl`. */
export function minableExpress(llmUrl: string): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-miner-"));
  cpSync(join(REPO_ROOT, "fixtures", "express-app"), root, {
    recursive: true,
    filter: (source) => !source.endsWith("expected.json"),
  });
  const config = {
    version: 1,
    exclude: ["node_modules/**"],
    llm: { provider: "openai-compatible", model: "fake-model", api_key_env: "FAKE_LLM_KEY", base_url: llmUrl },
    mining: { min_support: 0.5 },
  };
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  writeFileSync(join(root, ".invariant", "config.yml"), `${JSON.stringify(config, null, 2)}\n`);
  writeFileSync(join(root, ".invariant", "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(root, ".invariant", "rejected.yml"), "[]\n");
  return root;
}
