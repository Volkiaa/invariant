import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURE_NAMES = ["express-app", "fastify-app", "nextjs-app", "django-app", "fastapi-app"];

export function git(dir, args) {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Copy fixtures/<name> (without expected.json) to a new temp dir and make it a git repo with one commit on main. */
export function copyFixture(name) {
  const dir = mkdtempSync(join(tmpdir(), `invariant-${name}-`));
  cpSync(join(REPO_ROOT, "fixtures", name), dir, { recursive: true, filter: (src) => !src.endsWith("expected.json") });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "fixture@example.invalid"]);
  git(dir, ["config", "user.name", "fixture"]);
  commitAll(dir, "fixture");
  return dir;
}

export function commitAll(dir, message) {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
}

export function expectedFor(name) {
  return JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", name, "expected.json"), "utf8"));
}

export function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === ".git" || entry === ".invariant") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

/** Find the single line that carries a marker such as "ref:x1". Returns {file, line} with file relative to dir. */
export function markerLocation(dir, marker) {
  const hits = [];
  for (const full of listFiles(dir)) {
    readFileSync(full, "utf8")
      .split("\n")
      .forEach((text, i) => {
        if (new RegExp(`\\b${marker}\\b`).test(text)) hits.push({ file: relative(dir, full), line: i + 1 });
      });
  }
  if (hits.length !== 1) throw new Error(`marker ${marker} found ${hits.length} times in ${dir}`);
  return hits[0];
}

/** JSON is valid YAML, so invariant files are written as JSON without a YAML dependency. */
export function writeInvariant(dir, invariant) {
  mkdirSync(join(dir, ".invariant", "invariants"), { recursive: true });
  writeFileSync(
    join(dir, ".invariant", "invariants", `${invariant.id}.yml`),
    `${JSON.stringify(invariant, null, 2)}\n`,
  );
}
