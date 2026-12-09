import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { InvariantError } from "../../errors";
import { runInit } from "./init";

let root: string;
let stdout: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "invariant-init-"));
  stdout = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("runInit", () => {
  it("creates the .invariant layout, prints the created paths and exits 0", async () => {
    expect(await runInit(root)).toBe(0);

    expect(readdirSync(join(root, ".invariant/invariants"))).toEqual([]);
    expect(readFileSync(join(root, ".invariant/baseline.json"), "utf8")).toBe('{"version":1,"entries":[]}\n');
    expect(parseYaml(readFileSync(join(root, ".invariant/rejected.yml"), "utf8"))).toEqual([]);
    const out = stdout.join("");
    for (const path of [
      ".invariant/config.yml",
      ".invariant/invariants/",
      ".invariant/baseline.json",
      ".invariant/rejected.yml",
    ]) {
      expect(out).toContain(path);
    }
  });

  it("writes config.yml with the spec defaults and mining.min_support", async () => {
    await runInit(root);

    expect(parseYaml(readFileSync(join(root, ".invariant/config.yml"), "utf8"))).toEqual({
      version: 1,
      exclude: ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"],
      llm: { provider: "anthropic", model: "claude-sonnet-5-5", api_key_env: "ANTHROPIC_API_KEY" },
      mining: { min_support: 0.8 },
    });
  });

  it("creates .gitignore with the candidates directory when it is absent", async () => {
    await runInit(root);

    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe(".invariant/candidates/\n");
  });

  it.each([
    ["node_modules\n", "node_modules\n.invariant/candidates/\n"],
    ["node_modules", "node_modules\n.invariant/candidates/\n"],
  ])("appends the candidates directory to an existing .gitignore %j", async (before, after) => {
    writeFileSync(join(root, ".gitignore"), before);

    await runInit(root);

    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe(after);
  });

  it("leaves .gitignore alone when the candidates directory is already listed", async () => {
    writeFileSync(join(root, ".gitignore"), "node_modules\n.invariant/candidates/\n");

    await runInit(root);

    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe("node_modules\n.invariant/candidates/\n");
  });

  it("throws and changes no file when .invariant/ exists", async () => {
    await runInit(root);
    writeFileSync(join(root, ".invariant/config.yml"), "sentinel\n");

    const err = await runInit(root).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(InvariantError);
    expect((err as Error).message).toContain(".invariant/");
    expect(readFileSync(join(root, ".invariant/config.yml"), "utf8")).toBe("sentinel\n");
    expect(existsSync(join(root, ".gitignore"))).toBe(true);
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe(".invariant/candidates/\n");
  });
});
