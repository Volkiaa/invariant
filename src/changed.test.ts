import { execFileSync } from "node:child_process";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedFiles } from "./changed";
import { adoptExpressApp } from "./checker/testing";

let root: string;

beforeEach(() => {
  root = adoptExpressApp();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "fixture");
  commit("fixture");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function git(...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

function commit(message: string): void {
  git("add", "-A");
  git("commit", "-q", "-m", message);
}

function write(path: string, content: string): void {
  writeFileSync(join(root, path), content);
}

describe("changedFiles", () => {
  it.each<{ name: string; change: () => void; expected: string[] }>([
    {
      name: "a staged new file",
      change: () => {
        write("src/lib/staged.js", "export const staged = 1;\n");
        git("add", "src/lib/staged.js");
      },
      expected: ["src/lib/staged.js"],
    },
    {
      name: "an unstaged edit",
      change: () => appendFileSync(join(root, "src/routes/admin.js"), "\n"),
      expected: ["src/routes/admin.js"],
    },
    {
      name: "an untracked file",
      change: () => write("src/lib/untracked.js", "export const untracked = 1;\n"),
      expected: ["src/lib/untracked.js"],
    },
    {
      name: "a rename as its new path",
      change: () => git("mv", "src/lib/unused.js", "src/lib/renamed.js"),
      expected: ["src/lib/renamed.js"],
    },
    {
      name: "a deleted file as nothing",
      change: () => rmSync(join(root, "src/lib/unused.js")),
      expected: [],
    },
  ])("returns $name", async ({ change, expected }) => {
    change();

    expect(await changedFiles(root)).toEqual(expected);
  });

  it("drops the paths that config.exclude matches", async () => {
    writeFileSync(
      join(root, ".invariant", "config.yml"),
      'version: 1\nexclude: ["src/lib/**"]\nllm: { provider: anthropic, model: test, api_key_env: TEST_KEY }\n',
    );
    commit("exclude");
    write("src/lib/staged.js", "export const staged = 1;\n");
    git("add", "src/lib/staged.js");
    appendFileSync(join(root, "src/routes/admin.js"), "\n");

    expect(await changedFiles(root)).toEqual(["src/routes/admin.js"]);
  });
});
