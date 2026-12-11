import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordedCandidates, startFakeLlm } from "../../../test/harness/fake-llm.mjs";
import { expectedFixture, minableExpress, writeUserConfig } from "../../miner/testing";
import { runMineCommand } from "./mine";

type Llm = Awaited<ReturnType<typeof startFakeLlm>>;

const roots: string[] = [];
let stdout: string[] = [];

beforeEach(() => {
  process.env.FAKE_LLM_KEY = "fake-key";
  stdout = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete process.env.FAKE_LLM_KEY;
});

async function withLlm(responses: string[], run: (llm: Llm) => Promise<void>): Promise<void> {
  const llm = await startFakeLlm(responses);
  try {
    await run(llm);
  } finally {
    await llm.close();
  }
}

function tempRoot(llm: Llm): string {
  const root = minableExpress(llm.url);
  roots.push(root);
  return root;
}

function repoWithoutFramework(llm: Llm): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-mine-"));
  roots.push(root);
  mkdirSync(join(root, ".invariant", "invariants"), { recursive: true });
  const config = {
    version: 1,
    exclude: ["node_modules/**"],
    llm: { provider: "openai-compatible", model: "fake-model" },
    mining: { min_support: 0.5 },
  };
  writeFileSync(join(root, ".invariant", "config.yml"), `${JSON.stringify(config, null, 2)}\n`);
  writeFileSync(join(root, ".invariant", "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(root, ".invariant", "rejected.yml"), "[]\n");
  mkdirSync(join(root, "backend"));
  writeFileSync(join(root, "backend", "pyproject.toml"), '[project]\ndependencies = ["requests>=2.31"]\n');
  writeUserConfig(root, { base_url: llm.url, api_key_env: "FAKE_LLM_KEY" });
  return root;
}

describe("runMineCommand", () => {
  it("warns with the dependency files it read when no framework is found", async () => {
    await withLlm(["{}"], async (llm) => {
      const root = repoWithoutFramework(llm);
      const stderr: string[] = [];
      vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
        stderr.push(String(chunk));
        return true;
      });

      expect(await runMineCommand(root, { facts: true })).toBe(0);

      expect(stdout.join("")).toContain("Frameworks: none\n");
      expect(stderr.join("")).toBe("invariant: no framework found; dependency files read: backend/pyproject.toml\n");
    });
  });

  it("prints no warning when a framework is found", async () => {
    await withLlm(["{}"], async (llm) => {
      const root = tempRoot(llm);
      const stderr: string[] = [];
      vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
        stderr.push(String(chunk));
        return true;
      });

      expect(await runMineCommand(root, { facts: true })).toBe(0);

      expect(stderr.join("")).toBe("");
    });
  });

  it("prints the request payload and sends nothing with --dry-run, without an API key", async () => {
    await withLlm(["{}"], async (llm) => {
      const root = tempRoot(llm);
      process.env.FAKE_LLM_KEY = "";

      expect(await runMineCommand(root, { dryRun: true })).toBe(0);

      expect(llm.state.requests).toHaveLength(0);
      const payload = JSON.parse(stdout.join(""));
      expect(payload).toMatchObject({ model: "fake-model", provider: "openai-compatible", temperature: 0 });
      expect(payload.messages).toHaveLength(1);
      expect(stdout.join("")).toContain("[REDACTED:aws-access-key]");
      expect(stdout.join("")).not.toContain("AKIAIOSFODNN7EXAMPLE");
    });
  });

  it("prints the readable report without --json", async () => {
    await withLlm([recordedCandidates(expectedFixture("express-app")).content], async (llm) => {
      const root = tempRoot(llm);

      expect(await runMineCommand(root, {})).toBe(0);

      const out = stdout.join("");
      expect(out).toContain("admin-guard [guard] 3/4\n  src/routes/admin.js:21\n");
      expect(out).toContain("Dropped: 3\n");
      expect(out).toContain("bad-name invalid: ");
      expect(out).toContain("ghost-forbidden stale: ");
      expect(out).toContain("superuser-guard low-support: ");
      expect(out).toMatch(/Skipped: 0 rejected, 0 existing\n$/);
    });
  });
});
