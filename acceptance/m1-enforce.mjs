// Acceptance for docs/milestones/m1-enforce.md. Run: pnpm build && node acceptance/m1-enforce.mjs
// Live criteria (C20) run only with INVARIANT_LIVE=1 and an authenticated `gh`.
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  assert,
  cli,
  commitAll,
  copyFixture,
  criterion,
  decodeSarif,
  eq,
  expectedFor,
  FIXTURE_NAMES,
  finish,
  git,
  LIVE,
  markerLocation,
  pullRequestEvent,
  REPO_ROOT,
  runAction,
  sh,
  skip,
  startFakeGitHub,
  writeInvariant,
} from "./lib.mjs";

const ALL_IDS = ["admin-guard", "no-email-in-logs", "webhook-verified-first", "no-dangerous-call"];

/** Fixture copy with `init` and the 4 expected invariants, committed. */
function adopted(name, { mutate = (inv) => inv } = {}) {
  const dir = copyFixture(name);
  const r = cli(dir, ["init"]);
  assert(r.code === 0, `init failed: ${r.stderr}`);
  for (const e of expectedFor(name).invariants) writeInvariant(dir, mutate(structuredClone(e.invariant)));
  commitAll(dir, "adopt invariants");
  return dir;
}

function baselined(name, ids = ALL_IDS) {
  const dir = adopted(name);
  const r = cli(dir, ["check", "--update-baseline", ...ids, "--json"]);
  assert(r.code === 0 || ids.length < ALL_IDS.length, `update-baseline failed: ${r.code} ${r.stderr}`);
  commitAll(dir, "baseline");
  return dir;
}

const NEW_ROUTE = '\nrouter.get("/admin/secrets", async (req, res) => {\n  res.json(await db.exportAll());\n});\n';

function addUnguardedRoute(dir) {
  appendFileSync(join(dir, "src/routes/admin.js"), NEW_ROUTE);
  const lines = readFileSync(join(dir, "src/routes/admin.js"), "utf8").split("\n");
  return lines.findIndex((l) => l.includes('"/admin/secrets"')) + 1;
}

await criterion("C1", "init creates the .invariant layout", () => {
  const dir = copyFixture("express-app");
  const r = cli(dir, ["init"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  for (const f of ["config.yml", "invariants", "baseline.json", "rejected.yml"])
    assert(existsSync(join(dir, ".invariant", f)), `missing .invariant/${f}`);
  eq(
    JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8")),
    { version: 1, entries: [] },
    "baseline.json",
  );
  eq(parseYaml(readFileSync(join(dir, ".invariant/rejected.yml"), "utf8")), [], "rejected.yml");
  assert(
    readFileSync(join(dir, ".gitignore"), "utf8").split("\n").includes(".invariant/candidates/"),
    ".gitignore lacks .invariant/candidates/",
  );
});

await criterion("C2", "init refuses an existing .invariant/", () => {
  const dir = copyFixture("express-app");
  cli(dir, ["init"]);
  const before = readFileSync(join(dir, ".invariant/config.yml"), "utf8");
  const r = cli(dir, ["init"]);
  eq(r.code, 2, "exit code");
  assert(r.stderr.includes(".invariant/"), `stderr does not name .invariant/: ${r.stderr}`);
  eq(readFileSync(join(dir, ".invariant/config.yml"), "utf8"), before, "config.yml changed");
});

for (const name of FIXTURE_NAMES) {
  await criterion("C3", `${name}: one violation per invariant, on its marker line`, () => {
    const dir = adopted(name);
    const r = cli(dir, ["check", "--json"]);
    eq(r.code, 1, `exit code (stderr: ${r.stderr})`);
    eq(r.json.result, "fail", "result");
    eq(r.json.scan, "full", "scan");
    for (const e of expectedFor(name).invariants) {
      const got = r.json.violations
        .filter((v) => v.invariant === e.invariant.id)
        .map((v) => ({ file: v.file, line: v.line }));
      eq(
        got,
        e.expect.outliers.map((m) => markerLocation(dir, m)),
        `${e.invariant.id} violations`,
      );
    }
  });
  await criterion("C4", `${name}: targets and holding match expected.json`, () => {
    const dir = adopted(name);
    const r = cli(dir, ["check", "--json"]);
    for (const e of expectedFor(name).invariants) {
      const inv = r.json.invariants.find((i) => i.id === e.invariant.id);
      eq(
        { status: inv?.status, targets: inv?.targets, holding: inv?.holding },
        { status: "violated", targets: e.expect.targets, holding: e.expect.holding },
        e.invariant.id,
      );
    }
  });
}

await criterion("C5", "update-baseline records the named invariants and check then passes", () => {
  const dir = adopted("express-app");
  cli(dir, ["check", "--update-baseline", "admin-guard", "--json"]);
  let base = JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8"));
  eq(
    base.entries.map((e) => e.invariant),
    ["admin-guard"],
    "only admin-guard recorded",
  );
  cli(dir, ["check", "--update-baseline", ...ALL_IDS.slice(1), "--json"]);
  base = JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8"));
  const sorted = [...base.entries].sort((a, b) =>
    `${a.invariant}\0${a.file}\0${a.fingerprint}`.localeCompare(`${b.invariant}\0${b.file}\0${b.fingerprint}`),
  );
  eq(base.entries, sorted, "baseline sorted");
  eq(base.entries.length, 4, "baseline entries");
  const r = cli(dir, ["check", "--json"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  eq(r.json.result, "pass", "result");
  assert(
    r.json.violations.every((v) => v.baselined === true),
    "all violations baselined",
  );
});

await criterion("C6", "a new violation after the baseline fails alone", () => {
  const dir = baselined("express-app");
  const line = addUnguardedRoute(dir);
  const r = cli(dir, ["check", "--json"]);
  eq(r.code, 1, "exit code");
  eq(r.json.result, "fail", "result");
  eq(
    r.json.violations.filter((v) => !v.baselined).map((v) => [v.invariant, v.file, v.line]),
    [["admin-guard", "src/routes/admin.js", line]],
    "new violations",
  );
});

await criterion("C7", "fingerprints survive line shifts", () => {
  const dir = baselined("express-app");
  for (const m of ["ref:x1", "ref:x2", "ref:x3", "ref:x4"]) {
    const f = join(dir, markerLocation(dir, m).file);
    writeFileSync(f, `\n\n\n${readFileSync(f, "utf8")}`);
  }
  const r = cli(dir, ["check", "--json"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  eq(r.json.result, "pass", "result");
});

await criterion("C8", "a fixed outlier is reported as resolved and update-baseline prunes it", () => {
  const dir = baselined("express-app");
  const { file } = markerLocation(dir, "ref:x4");
  const p = join(dir, file);
  writeFileSync(
    p,
    readFileSync(p, "utf8")
      .split("\n")
      .filter((l) => !l.includes("ref:x4"))
      .join("\n"),
  );
  const r = cli(dir, ["check", "--json"]);
  eq(r.json.result, "pass", "result");
  eq(
    r.json.resolved_baseline.map((e) => e.invariant),
    ["no-dangerous-call"],
    "resolved_baseline",
  );
  cli(dir, ["check", "--update-baseline", "no-dangerous-call", "--json"]);
  const base = JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8"));
  assert(!base.entries.some((e) => e.invariant === "no-dangerous-call"), "entry not pruned");
  eq(base.entries.length, 3, "other entries kept");
});

await criterion("C9", "warn violations do not fail", () => {
  const dir = adopted("express-app", { mutate: (inv) => ({ ...inv, severity: "warn" }) });
  const r = cli(dir, ["check", "--json"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  eq(r.json.result, "pass", "result");
  eq(r.json.violations.length, 4, "violations listed");
  assert(
    r.json.violations.every((v) => v.severity === "warn"),
    "severity warn",
  );
});

for (const severity of ["block", "warn"]) {
  await criterion("C10", `a stale ${severity} invariant fails`, () => {
    const dir = baselined("express-app");
    const inv = { ...expectedFor("express-app").invariants[0].invariant, scope: ["src/no-such-dir/**"], severity };
    writeInvariant(dir, inv);
    const r = cli(dir, ["check", "--json"]);
    eq(r.code, 1, "exit code");
    eq(r.json.result, "fail", "result");
    eq(r.json.invariants.find((i) => i.id === "admin-guard").status, "stale", "status");
  });
}

const base = expectedFor("express-app").invariants;
const guardInv = base[0].invariant;
const INVALID = [
  ["unknown kind", { ...guardInv, kind: "magic" }, "kind"],
  ["id differs from file name", { ...guardInv, id: "other-id" }, "id", "admin-guard.yml"],
  ["guard name injection", { ...guardInv, guard: { framework: "express", guard: "requireAdmin(); $X" } }, "guard"],
  ["bad source field", { ...base[1].invariant, flow: { sources: ["e-mail"], sinks: ["log"] } }, "sources"],
  ["unknown sink", { ...base[1].invariant, flow: { sources: ["email"], sinks: ["stdout"] } }, "sinks"],
  ["two params blocks", { ...guardInv, forbidden: { call: "eval" } }, "forbidden"],
  ["no params block", { ...guardInv, guard: undefined }, "guard"],
  ["unknown top-level field", { ...guardInv, colour: "red" }, "colour"],
];
for (const [label, inv, field, fileName] of INVALID) {
  await criterion("C11", `invalid file rejected before Opengrep: ${label}`, () => {
    const dir = copyFixture("express-app");
    cli(dir, ["init"]);
    const name = fileName ?? `${inv.id}.yml`;
    writeFileSync(join(dir, ".invariant/invariants", name), `${JSON.stringify(inv, null, 2)}\n`);
    const cache = mkdtempSync(join(tmpdir(), "invariant-cache-"));
    for (const args of [
      ["check", "--json"],
      ["status", "--json"],
      ["compile", inv.id],
    ]) {
      const r = cli(dir, args, { XDG_CACHE_HOME: cache });
      eq(r.code, 2, `${args[0]} exit code`);
      assert(
        r.stderr.includes(name) && r.stderr.includes(field),
        `${args[0]} stderr must name ${name} and ${field}: ${r.stderr}`,
      );
    }
    eq(
      readdirSync(cache).flatMap((d) => readdirSync(join(cache, d))),
      [],
      "Opengrep was downloaded, so it ran before validation",
    );
  });
}

function opengrepBinary() {
  const dir = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "invariant");
  const bin = existsSync(dir) && readdirSync(dir).find((f) => f.startsWith("opengrep-"));
  assert(bin, `no cached Opengrep in ${dir}`);
  return join(dir, bin);
}

await criterion("C12", "compile prints two rules that Opengrep runs without error", () => {
  const dir = adopted("express-app");
  for (const id of ALL_IDS) {
    const r = cli(dir, ["compile", id]);
    eq(r.code, 0, `${id} exit code (stderr: ${r.stderr})`);
    const doc = parseYaml(r.stdout);
    eq(doc.rules.length, 2, `${id} rule count`);
    const file = join(mkdtempSync(join(tmpdir(), "invariant-rule-")), "rules.yml");
    writeFileSync(file, r.stdout);
    const run = sh(opengrepBinary(), ["scan", "--config", file, "--json", dir]);
    eq(run.code, 0, `${id} Opengrep exit (stderr: ${run.stderr.slice(0, 300)})`);
    eq(JSON.parse(run.stdout).errors, [], `${id} Opengrep errors`);
  }
  eq(cli(dir, ["compile", "no-such-id"]).code, 2, "unknown id exit code");
});

await criterion("C13", "status lists the baseline and exits 0", () => {
  const dir = baselined("express-app");
  addUnguardedRoute(dir);
  const r = cli(dir, ["status", "--json"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  for (const id of ALL_IDS) {
    const inv = r.json.invariants.find((i) => i.id === id);
    assert(inv && ["ok", "violated", "stale"].includes(inv.status), `${id} status`);
    eq(inv.baseline.length, 1, `${id} baseline entries`);
    assert(
      inv.baseline.every((b) => b.file && b.line && b.fingerprint?.startsWith("sha256:")),
      `${id} baseline entry shape`,
    );
  }
});

await criterion("C14", "Opengrep is downloaded, verified, and a tampered binary is refused", () => {
  const dir = adopted("express-app");
  const cache = mkdtempSync(join(tmpdir(), "invariant-cache-"));
  const first = cli(dir, ["check", "--json"], { XDG_CACHE_HOME: cache });
  eq(first.code, 1, `first run exit code (stderr: ${first.stderr})`);
  const bin = readdirSync(join(cache, "invariant")).find((f) => f.startsWith("opengrep-"));
  assert(bin, "binary not cached");
  const p = join(cache, "invariant", bin);
  const bytes = readFileSync(p);
  bytes[bytes.length - 1] ^= 0xff;
  writeFileSync(p, bytes);
  const second = cli(dir, ["check", "--json"], { XDG_CACHE_HOME: cache });
  eq(second.code, 2, "tampered exit code");
  assert(second.stderr.includes("checksum mismatch"), `stderr: ${second.stderr}`);
});

/** S5 setup: a baselined repo, then one PR commit that adds an unguarded admin route. */
function prSetup(ids = ALL_IDS) {
  const dir = baselined("express-app", ids);
  const line = addUnguardedRoute(dir);
  commitAll(dir, "add secrets route");
  const sha = git(dir, ["rev-parse", "HEAD"]).trim();
  const diff = git(dir, ["diff", "HEAD~1", "--", "src/routes/admin.js"]);
  const patch = diff.slice(diff.indexOf("@@"));
  return { dir, line, sha, prFiles: [{ filename: "src/routes/admin.js", status: "modified", patch }] };
}

const posts = (gh, re) => gh.state.requests.filter((r) => r.method === "POST" && re.test(r.path));

await criterion("C15", "Action on a PR: one inline comment, one summary comment, SARIF, exit 1", async () => {
  const { dir, line, sha, prFiles } = prSetup();
  const gh = await startFakeGitHub({ prFiles });
  try {
    const r = await runAction({
      workspace: dir,
      eventName: "pull_request",
      event: pullRequestEvent({ sha }),
      apiUrl: gh.url,
    });
    eq(r.code, 1, `exit code (stderr: ${r.stderr.slice(0, 500)})`);
    const reviews = posts(gh, /\/pulls\/1\/reviews$/);
    eq(reviews.length, 1, "reviews posted");
    eq(reviews[0].body.commit_id, sha, "review commit_id");
    const comments = reviews[0].body.comments;
    eq(
      comments.map((c) => [c.path, c.line]),
      [["src/routes/admin.js", line]],
      "inline comments",
    );
    for (const s of ["admin-guard", guardInv.description, "<!-- invariant:fp=sha256:"])
      assert(comments[0].body.includes(s), `comment lacks ${s}`);
    const summaries = posts(gh, /\/issues\/1\/comments$/);
    eq(summaries.length, 1, "summary comments");
    assert(summaries[0].body.body.startsWith("<!-- invariant:summary -->"), "summary marker");
    const sarif = posts(gh, /\/code-scanning\/sarifs$/);
    eq(sarif.length, 1, "SARIF uploads");
    eq(sarif[0].body.commit_sha, sha, "SARIF commit_sha");
    eq(
      decodeSarif(sarif[0].body).runs[0].results.map((x) => x.ruleId),
      ["admin-guard"],
      "SARIF results",
    );
  } finally {
    await gh.close();
  }
});

await criterion("C16", "a second run does not repeat comments and updates the summary", async () => {
  const { dir, sha, prFiles } = prSetup();
  const gh = await startFakeGitHub({ prFiles });
  try {
    await runAction({ workspace: dir, eventName: "pull_request", event: pullRequestEvent({ sha }), apiUrl: gh.url });
    const before = gh.state.requests.length;
    await runAction({ workspace: dir, eventName: "pull_request", event: pullRequestEvent({ sha }), apiUrl: gh.url });
    const second = gh.state.requests.slice(before);
    const newComments = second
      .filter((r) => r.method === "POST" && /\/pulls\/1\/reviews$/.test(r.path))
      .flatMap((r) => r.body.comments ?? []);
    eq(newComments.length, 0, "new inline comments");
    eq(
      second.filter((r) => r.method === "POST" && /\/issues\/1\/comments$/.test(r.path)).length,
      0,
      "new summary comments",
    );
    eq(
      second.filter((r) => r.method === "PATCH" && /\/issues\/comments\/\d+$/.test(r.path)).length,
      1,
      "summary updates",
    );
  } finally {
    await gh.close();
  }
});

await criterion("C17", "violations outside the diff go to the summary only", async () => {
  const { dir, sha, prFiles } = prSetup(ALL_IDS.filter((id) => id !== "no-email-in-logs"));
  const gh = await startFakeGitHub({ prFiles });
  try {
    await runAction({ workspace: dir, eventName: "pull_request", event: pullRequestEvent({ sha }), apiUrl: gh.url });
    const comments = posts(gh, /\/pulls\/1\/reviews$/).flatMap((r) => r.body.comments ?? []);
    eq(
      comments.map((c) => c.path),
      ["src/routes/admin.js"],
      "inline comment paths",
    );
    const summary = posts(gh, /\/issues\/1\/comments$/)[0]?.body.body ?? "";
    assert(
      summary.includes("src/routes/users.js") && summary.includes("no-email-in-logs"),
      "summary lacks the outside-diff violation",
    );
  } finally {
    await gh.close();
  }
});

await criterion("C18", "fork PR: no comments, job summary, 403 SARIF is a warning only on forks", async () => {
  const { dir, sha, prFiles } = prSetup();
  const gh = await startFakeGitHub({ prFiles, sarifStatus: 403 });
  try {
    const fork = await runAction({
      workspace: dir,
      eventName: "pull_request",
      event: pullRequestEvent({ sha, fork: true }),
      apiUrl: gh.url,
    });
    eq(fork.code, 1, "fork exit code");
    eq(posts(gh, /\/(pulls\/1\/reviews|issues\/1\/comments)$/).length, 0, "comments on fork PR");
    assert(fork.summary.includes("admin-guard"), "job summary lacks the result table");
    const own = await runAction({
      workspace: dir,
      eventName: "pull_request",
      event: pullRequestEvent({ sha }),
      apiUrl: gh.url,
    });
    assert(
      own.code !== 0 && /403/.test(own.stdout + own.stderr),
      "403 on a non-fork PR must fail with the status in the log",
    );
  } finally {
    await gh.close();
  }
});

await criterion("C19", "a clean PR passes and says so", async () => {
  const dir = baselined("express-app");
  writeFileSync(join(dir, "NOTES.md"), "notes\n");
  commitAll(dir, "notes");
  const sha = git(dir, ["rev-parse", "HEAD"]).trim();
  const gh = await startFakeGitHub({
    prFiles: [{ filename: "NOTES.md", status: "added", patch: "@@ -0,0 +1 @@\n+notes" }],
  });
  try {
    const r = await runAction({
      workspace: dir,
      eventName: "pull_request",
      event: pullRequestEvent({ sha }),
      apiUrl: gh.url,
    });
    eq(r.code, 0, `exit code (stderr: ${r.stderr.slice(0, 500)})`);
    assert((posts(gh, /\/issues\/1\/comments$/)[0]?.body.body ?? "").includes("All invariants hold."), "summary text");
  } finally {
    await gh.close();
  }
});

if (LIVE) {
  await criterion("C20", "live PR on Volkiaa/invariant-sandbox", async () => {
    const SANDBOX = "Volkiaa/invariant-sandbox";
    const head = sh("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT }).stdout.trim();
    assert(
      sh("git", ["branch", "-r", "--contains", head], { cwd: REPO_ROOT }).stdout.includes("origin/"),
      "HEAD must be pushed so the sandbox can use the Action at this commit",
    );
    if (sh("gh", ["repo", "view", SANDBOX]).code !== 0)
      assert(sh("gh", ["repo", "create", SANDBOX, "--public"]).code === 0, "cannot create sandbox repo");
    const dir = baselined("express-app");
    const wf = join(dir, ".github/workflows");
    sh("mkdir", ["-p", wf]);
    writeFileSync(
      join(wf, "invariant.yml"),
      [
        "name: invariant",
        "on: [pull_request]",
        "permissions: { contents: read, pull-requests: write, security-events: write }",
        "jobs:",
        "  check:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/checkout@v4",
        `      - uses: Volkiaa/invariant@${head}`,
        "",
      ].join("\n"),
    );
    commitAll(dir, "sandbox base");
    git(dir, ["remote", "add", "origin", `https://github.com/${SANDBOX}.git`]);
    sh("gh", ["auth", "setup-git"]);
    git(dir, ["push", "-q", "-f", "origin", "main"]);
    const branch = `live-${Date.now()}`;
    git(dir, ["checkout", "-q", "-b", branch]);
    addUnguardedRoute(dir);
    commitAll(dir, "add secrets route");
    git(dir, ["push", "-q", "origin", branch]);
    const pr = sh("gh", [
      "pr",
      "create",
      "-R",
      SANDBOX,
      "--head",
      branch,
      "--title",
      `live ${branch}`,
      "--body",
      "acceptance C20",
    ]);
    assert(pr.code === 0, pr.stderr);
    const number = pr.stdout.trim().split("/").pop();
    let run;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 10_000));
      run = JSON.parse(
        sh("gh", ["run", "list", "-R", SANDBOX, "--branch", branch, "--json", "status,conclusion", "-L", "1"]).stdout,
      )[0];
      if (run?.status === "completed") break;
    }
    eq(run?.conclusion, "failure", "workflow conclusion");
    const comments = JSON.parse(sh("gh", ["api", `repos/${SANDBOX}/pulls/${number}/comments`]).stdout);
    // Code scanning also comments on the alert; C20 counts only the Action's comments.
    eq(comments.filter((c) => c.user.login === "github-actions[bot]").length, 1, "review comments from the Action");
    const alerts = JSON.parse(
      sh("gh", ["api", `repos/${SANDBOX}/code-scanning/alerts?ref=refs/pull/${number}/merge&state=open`]).stdout,
    );
    assert(
      alerts.some((a) => a.rule.id === "admin-guard"),
      "no open admin-guard alert",
    );
    sh("gh", ["pr", "close", number, "-R", SANDBOX, "--delete-branch"]);
  });
} else {
  skip("C20", "live PR on Volkiaa/invariant-sandbox", "set INVARIANT_LIVE=1");
}

await criterion("C21", "lint, typecheck, test, CI workflow and a current dist/", () => {
  for (const script of ["lint", "typecheck", "test"]) {
    const r = sh("pnpm", [script], { cwd: REPO_ROOT });
    eq(r.code, 0, `pnpm ${script} (output: ${(r.stdout + r.stderr).slice(-500)})`);
  }
  eq(sh("pnpm", ["build"], { cwd: REPO_ROOT }).code, 0, "pnpm build");
  eq(sh("git", ["diff", "--exit-code", "--", "dist/"], { cwd: REPO_ROOT }).code, 0, "dist/ is not current");
  const wfDir = join(REPO_ROOT, ".github/workflows");
  const ci = existsSync(wfDir)
    ? readdirSync(wfDir)
        .map((f) => readFileSync(join(wfDir, f), "utf8"))
        .join("\n")
    : "";
  for (const s of ["pull_request", "pnpm lint", "pnpm typecheck", "pnpm test"])
    assert(ci.includes(s), `CI workflow lacks ${s}`);
});

await criterion("C22", "README documents M1", () => {
  const readme = existsSync(join(REPO_ROOT, "README.md")) ? readFileSync(join(REPO_ROOT, "README.md"), "utf8") : "";
  for (const s of [
    "invariant init",
    "invariant check",
    "invariant status",
    "invariant compile",
    "--update-baseline",
    "guard:",
    "flow:",
    "order:",
    "forbidden:",
    "http-response",
    "error-report",
    "security-events: write",
    "pull-requests: write",
  ]) {
    assert(readme.includes(s), `README lacks "${s}"`);
  }
});

finish();
