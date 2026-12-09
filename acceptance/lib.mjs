import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { REPO_ROOT } from "../test/harness/fixtures.mjs";

export { startFakeGitHub } from "../test/harness/fake-github.mjs";
export { recordedCandidates, startFakeLlm } from "../test/harness/fake-llm.mjs";
export * from "../test/harness/fixtures.mjs";

export const CLI = join(REPO_ROOT, "dist", "cli.js");
export const ACTION = join(REPO_ROOT, "dist", "action.js");
export const LIVE = process.env.INVARIANT_LIVE === "1";

const results = [];

/** Run one criterion. A thrown error marks it FAIL; the run continues with the next criterion. */
export async function criterion(id, title, fn) {
  try {
    await fn();
    results.push({ id, ok: true });
    console.log(`PASS ${id} ${title}`);
  } catch (err) {
    results.push({ id, ok: false });
    console.log(
      `FAIL ${id} ${title}\n     ${String(err?.stack ?? err)
        .split("\n")
        .slice(0, 4)
        .join("\n     ")}`,
    );
  }
}

export function skip(id, title, reason) {
  console.log(`SKIP ${id} ${title} (${reason})`);
}

export function finish() {
  const failed = results.filter((r) => !r.ok).map((r) => r.id);
  console.log(
    `\n${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.join(", ")}` : ""}`,
  );
  process.exit(failed.length ? 1 : 0);
}

export function assert(cond, message) {
  if (!cond) throw new Error(message);
}

export function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}

/** Run the built CLI synchronously. Returns {code, stdout, stderr, json}. */
export function cli(cwd, args, env = {}) {
  assert(existsSync(CLI), `${CLI} does not exist (run pnpm build)`);
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 300_000,
  });
  let json;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    json = undefined;
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

/** Run the CLI asynchronously, for runs that talk to an in-process fake server. */
export function cliAsync(cwd, args, env = {}) {
  assert(existsSync(CLI), `${CLI} does not exist (run pnpm build)`);
  return runNode(CLI, args, cwd, env);
}

export function runNode(script, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("close", (code) => {
      let json;
      try {
        json = JSON.parse(stdout);
      } catch {
        json = undefined;
      }
      resolve({ code, stdout, stderr, json });
    });
  });
}

/** Run the built Action entry point against a fake GitHub API. */
export async function runAction({ workspace, eventName, event, apiUrl, inputs = {}, env = {} }) {
  assert(existsSync(ACTION), `${ACTION} does not exist (run pnpm build)`);
  const dir = mkdtempSync(join(tmpdir(), "invariant-action-"));
  const eventPath = join(dir, "event.json");
  const summaryPath = join(dir, "summary.md");
  writeFileSync(eventPath, JSON.stringify(event));
  writeFileSync(summaryPath, "");
  const inputEnv = Object.fromEntries(
    Object.entries({ "github-token": "fake-token", ...inputs }).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v]),
  );
  const r = await runNode(ACTION, [], workspace, {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: "acme/app",
    GITHUB_SHA: event.pull_request?.head?.sha ?? "a".repeat(40),
    GITHUB_REF: event.pull_request ? `refs/pull/${event.pull_request.number}/merge` : "refs/heads/main",
    GITHUB_API_URL: apiUrl,
    GITHUB_WORKSPACE: workspace,
    GITHUB_STEP_SUMMARY: summaryPath,
    RUNNER_TEMP: dir,
    ...inputEnv,
    ...env,
  });
  return { ...r, summary: readFileSync(summaryPath, "utf8") };
}

export function pullRequestEvent({ sha, fork = false }) {
  return {
    action: "synchronize",
    number: 1,
    repository: { full_name: "acme/app", name: "app", owner: { login: "acme" } },
    pull_request: {
      number: 1,
      head: { sha, ref: "feature", repo: { full_name: fork ? "mallory/app" : "acme/app" } },
      base: { ref: "main", repo: { full_name: "acme/app" } },
    },
  };
}

export function decodeSarif(body) {
  return JSON.parse(gunzipSync(Buffer.from(body.sarif, "base64")).toString("utf8"));
}

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
