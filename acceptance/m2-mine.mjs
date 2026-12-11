// Acceptance for docs/milestones/m2-mine.md. Run: pnpm build && node acceptance/m2-mine.mjs
// Live criterion C14 runs only with INVARIANT_LIVE=1 and ANTHROPIC_API_KEY.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  assert,
  cli,
  cliAsync,
  commitAll,
  copyFixture,
  criterion,
  eq,
  expectedFor,
  FIXTURE_NAMES,
  finish,
  LIVE,
  markerLocation,
  REPO_ROOT,
  recordedCandidates,
  runAction,
  sh,
  skip,
  startFakeGitHub,
  startFakeLlm,
} from "./lib.mjs";

const KEY_ENV = { FAKE_LLM_KEY: "fake-key" };
const EXCLUDE = ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"];

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

function configure(dir, llm) {
  writeFileSync(
    join(dir, ".invariant/config.yml"),
    `${JSON.stringify({ version: 1, exclude: EXCLUDE, llm, mining: { min_support: 0.5 } }, null, 2)}\n`,
  );
}

// The CLI children inherit process.env, so they read this user config, never the real one.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "invariant-xdg-config-"));

function configureUser(llmUrl) {
  const dir = join(process.env.XDG_CONFIG_HOME, "invariant");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "config.yml"),
    `${JSON.stringify({ llm: { provider: "openai-compatible", base_url: llmUrl, api_key_env: "FAKE_LLM_KEY" } })}\n`,
  );
}

/** Fixture copy with init, config.yml for the fake model, and a user config pointing to the fake LLM server. */
function minable(name, llmUrl) {
  const dir = copyFixture(name);
  const r = cli(dir, ["init"]);
  assert(r.code === 0, `init failed: ${r.stderr}`);
  configure(dir, { provider: "openai-compatible", model: "fake-model" });
  configureUser(llmUrl);
  commitAll(dir, "init");
  return dir;
}

async function withLlm(responses, fn) {
  const llm = await startFakeLlm(responses);
  try {
    return await fn(llm);
  } finally {
    await llm.close();
  }
}

const candidateIds = (dir) =>
  existsSync(join(dir, ".invariant/candidates")) ? readdirSync(join(dir, ".invariant/candidates")).sort() : [];
const messagesText = (request) =>
  request.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");

for (const name of FIXTURE_NAMES) {
  await criterion("C1", `${name}: fact index without an LLM call`, async () => {
    const expected = expectedFor(name);
    await withLlm(["{}"], async (llm) => {
      const dir = minable(name, llm.url);
      const r = await cliAsync(dir, ["mine", "--facts", "--json"]);
      eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
      eq(llm.state.requests.length, 0, "LLM requests");
      const facts = r.json;
      assert(facts.frameworks.includes(expected.framework), `frameworks: ${facts.frameworks}`);
      const guard = expected.invariants.find((e) => e.invariant.kind === "guard");
      const scopeFiles = new Set(guard.invariant.scope.flatMap((g) => (g.includes("*") ? [] : [g])));
      const handlers = facts.handlers.filter((h) =>
        scopeFiles.size ? scopeFiles.has(h.file) : h.file.startsWith(guard.invariant.scope[0].replace("/**", "")),
      );
      eq(handlers.length, guard.expect.targets, "handlers in guard scope");
      const outlier = markerLocation(dir, "ref:x1");
      for (const h of handlers) {
        assert(h.method && "route" in h, `handler shape ${JSON.stringify(h)}`);
        const isOutlier = h.file === outlier.file && h.line === outlier.line;
        eq(h.guards.includes(guard.invariant.guard.guard), !isOutlier, `guards of ${h.file}:${h.line}`);
      }
      assert(
        handlers.some((h) => h.file === outlier.file && h.line === outlier.line),
        "outlier handler missing",
      );
      const sinkAt = markerLocation(dir, "ref:x2");
      const sink = facts.sinks.find((s) => s.file === sinkAt.file && s.line === sinkAt.line);
      assert(
        sink && sink.catalog === "log" && sink.fields.includes("email"),
        `sink at ${sinkAt.file}:${sinkAt.line}: ${JSON.stringify(sink)}`,
      );
      const order = expected.invariants.find((e) => e.invariant.kind === "order").invariant.order;
      const forbidden = expected.invariants.find((e) => e.invariant.kind === "forbidden").invariant.forbidden.call;
      const callees = facts.calls.map((c) => c.callee);
      for (const c of [order.first, order.then, forbidden]) assert(callees.includes(c), `calls lacks ${c}`);
    });
  });
}

for (const name of FIXTURE_NAMES) {
  await criterion("C2", `${name}: candidates written with measured support`, async () => {
    const expected = expectedFor(name);
    const rec = recordedCandidates(expected);
    await withLlm([rec.content], async (llm) => {
      const dir = minable(name, llm.url);
      const r = await cliAsync(dir, ["mine", "--json"], KEY_ENV);
      eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
      eq(candidateIds(dir), expected.invariants.map((e) => `${e.invariant.id}.yml`).sort(), "candidate files");
      for (const good of rec.good) {
        const { rationale, ...want } = good;
        const file = parseYaml(readFileSync(join(dir, ".invariant/candidates", `${good.id}.yml`), "utf8"));
        eq(canonical(file), canonical(want), `${good.id} candidate file`);
      }
      for (const e of expected.invariants) {
        const c = r.json.candidates.find((x) => x.id === e.invariant.id);
        eq(
          { targets: c?.targets, holding: c?.holding, outliers: c?.outliers },
          {
            targets: e.expect.targets,
            holding: e.expect.holding,
            outliers: e.expect.outliers.map((m) => markerLocation(dir, m)),
          },
          e.invariant.id,
        );
      }
    });
  });
}

await criterion("C3", "low-support, stale and invalid candidates are dropped with a reason", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = minable("express-app", llm.url);
    const r = await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    const reasons = Object.fromEntries(r.json.dropped.map((d) => [d.id, d.reason]));
    eq(reasons, { "bad-name": "invalid", "ghost-forbidden": "stale", "superuser-guard": "low-support" }, "dropped");
    for (const id of Object.keys(reasons))
      assert(!existsSync(join(dir, ".invariant/candidates", `${id}.yml`)), `${id} file written`);
  });
});

await criterion("C4", "the LLM request: temperature 0, facts, no unrelated file, no long snippet", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = minable("express-app", llm.url);
    await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    eq(llm.state.requests.length, 1, "requests");
    const req = llm.state.requests[0];
    eq(req.temperature, 0, "temperature");
    const text = messagesText(req);
    assert(text.includes("/admin/export"), "fact index (the /admin/export route) missing from the request");
    assert(!text.includes("INVARIANT_SENTINEL_NOT_A_FACT"), "unrelated file content sent");
    assert(!text.includes("INVARIANT_DEEP_LINE"), "snippet longer than 20 lines sent");
  });
});

await criterion("C5", "dry-run prints the redacted payload and sends nothing", async () => {
  await withLlm(["{}"], async (llm) => {
    const dir = minable("express-app", llm.url);
    const r = await cliAsync(dir, ["mine", "--dry-run"]);
    eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
    eq(llm.state.requests.length, 0, "LLM requests");
    assert(r.json && Array.isArray(r.json.messages), "stdout is not the JSON payload");
    assert(!r.stdout.includes("AKIAIOSFODNN7EXAMPLE"), "AWS key not redacted");
    assert(r.stdout.includes("[REDACTED:aws-access-key]"), "redaction placeholder missing");
  });
});

await criterion("C6", "one retry with the validation error, then a loud failure", async () => {
  const valid = recordedCandidates(expectedFor("express-app")).content;
  await withLlm(["not json at all", valid], async (llm) => {
    const dir = minable("express-app", llm.url);
    const r = await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    eq(r.code, 0, `retry then success (stderr: ${r.stderr})`);
    eq(llm.state.requests.length, 2, "requests");
    const [first, second] = llm.state.requests;
    eq(second.messages.slice(0, first.messages.length), first.messages, "retry keeps the first messages");
    eq(second.messages[first.messages.length]?.role, "assistant", "invalid response echoed");
    const last = second.messages.at(-1);
    assert(
      last.role === "user" && String(last.content).startsWith("Your response was invalid:"),
      `last message: ${JSON.stringify(last)}`,
    );
  });
  await withLlm(["not json at all"], async (llm) => {
    const dir = minable("express-app", llm.url);
    const r = await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    eq(r.code, 2, "exit code after two invalid responses");
    assert(r.stderr.includes("not json at all"), "raw response not in stderr");
    eq(candidateIds(dir), [], "candidate files");
  });
});

/** S1: mine, accept admin-guard, reject no-dangerous-call. */
async function s1(llm) {
  const dir = minable("express-app", llm.url);
  await cliAsync(dir, ["mine", "--json"], KEY_ENV);
  eq(cli(dir, ["review", "--accept", "admin-guard"]).code, 0, "accept exit code");
  eq(cli(dir, ["review", "--reject", "no-dangerous-call"]).code, 0, "reject exit code");
  return dir;
}

await criterion("C7", "accept makes an invariant with its outliers baselined", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = await s1(llm);
    const inv = parseYaml(readFileSync(join(dir, ".invariant/invariants/admin-guard.yml"), "utf8"));
    eq(inv.severity, "block", "severity");
    assert(!existsSync(join(dir, ".invariant/candidates/admin-guard.yml")), "candidate not moved");
    const base = JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8"));
    eq(
      base.entries.map((e) => [e.invariant, e.file, e.line]),
      [["admin-guard", ...Object.values(markerLocation(dir, "ref:x1"))]],
      "baseline",
    );
    const r = cli(dir, ["check", "--json"]);
    eq(r.code, 0, `check exit code (stderr: ${r.stderr})`);
    const all = minable("express-app", llm.url);
    await cliAsync(all, ["mine", "--json"], KEY_ENV);
    eq(cli(all, ["review", "--accept-all"]).code, 0, "accept-all exit code");
    eq(
      readdirSync(join(all, ".invariant/invariants")).filter((f) => f.endsWith(".yml")).length,
      4,
      "invariants after accept-all",
    );
    eq(cli(all, ["check", "--json"]).code, 0, "check after accept-all");
  });
});

await criterion("C8", "reject records the canonical key; rejecting an invariant removes it", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = await s1(llm);
    const rejected = parseYaml(readFileSync(join(dir, ".invariant/rejected.yml"), "utf8"));
    const forb = expectedFor("express-app").invariants.find((e) => e.invariant.id === "no-dangerous-call").invariant;
    const key = `sha256:${createHash("sha256")
      .update(
        canonical({
          kind: forb.kind,
          language: forb.language,
          scope: [...forb.scope].sort(),
          forbidden: forb.forbidden,
        }),
      )
      .digest("hex")}`;
    eq(
      rejected.map((x) => [x.id, x.kind, x.key]),
      [["no-dangerous-call", "forbidden", key]],
      "rejected.yml",
    );
    assert(rejected[0].rejected_at, "rejected_at missing");
    eq(cli(dir, ["review", "--reject", "admin-guard"]).code, 0, "reject invariant exit code");
    assert(!existsSync(join(dir, ".invariant/invariants/admin-guard.yml")), "invariant file kept");
    eq(JSON.parse(readFileSync(join(dir, ".invariant/baseline.json"), "utf8")).entries, [], "baseline entries kept");
  });
});

await criterion("C9", "mining again skips rejected and existing candidates", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = await s1(llm);
    const r = await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
    eq(r.json.candidates.map((c) => c.id).sort(), ["no-email-in-logs", "webhook-verified-first"], "candidates");
    eq([r.json.skipped_existing, r.json.skipped_rejected], [1, 1], "skipped counts");
  });
});

skip("C10", "interactive review in a terminal", "checked by hand at acceptance");
await criterion("C10", "review without a terminal and without a flag exits 2", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = minable("express-app", llm.url);
    await cliAsync(dir, ["mine", "--json"], KEY_ENV);
    const r = cli(dir, ["review"]);
    eq(r.code, 2, "exit code");
    assert(r.stderr.includes("--accept"), `stderr does not name the flags: ${r.stderr}`);
  });
});

await criterion("C11", "a missing API key fails loudly; dry-run and facts need none", async () => {
  await withLlm(["{}"], async (llm) => {
    const dir = minable("express-app", llm.url);
    const r = await cliAsync(dir, ["mine", "--json"], { FAKE_LLM_KEY: "" });
    eq(r.code, 2, "exit code");
    assert(r.stderr.includes("FAKE_LLM_KEY"), `stderr does not name the env var: ${r.stderr}`);
    eq((await cliAsync(dir, ["mine", "--dry-run"], { FAKE_LLM_KEY: "" })).code, 0, "dry-run exit code");
    eq((await cliAsync(dir, ["mine", "--facts", "--json"], { FAKE_LLM_KEY: "" })).code, 0, "facts exit code");
  });
});

const scheduleEvent = {
  schedule: "0 3 * * 1",
  repository: { full_name: "acme/app", name: "app", owner: { login: "acme" } },
};

await criterion("C12", "scheduled mining opens a PR through the Git Data API", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = minable("express-app", llm.url);
    const gh = await startFakeGitHub();
    try {
      const r = await runAction({
        workspace: dir,
        eventName: "schedule",
        event: scheduleEvent,
        apiUrl: gh.url,
        inputs: { mode: "mine", "llm-api-key": "fake-key", "llm-base-url": llm.url },
      });
      eq(r.code, 0, `exit code (stderr: ${r.stderr.slice(0, 500)})`);
      const reqs = gh.state.requests.filter((x) => x.method === "POST");
      const tree = reqs.find((x) => x.path.endsWith("/git/trees"));
      const paths = (tree?.body.tree ?? []).map((t) => t.path).sort();
      eq(
        paths,
        [
          ".invariant/baseline.json",
          ...["admin-guard", "no-dangerous-call", "no-email-in-logs", "webhook-verified-first"].map(
            (id) => `.invariant/invariants/${id}.yml`,
          ),
        ],
        "tree paths",
      );
      assert(
        reqs.some((x) => x.path.endsWith("/git/commits")),
        "no commit created",
      );
      const ref = reqs.find((x) => x.path.endsWith("/git/refs"));
      assert(/^refs\/heads\/invariant\/mine-\d{8}$/.test(ref?.body.ref ?? ""), `ref: ${ref?.body.ref}`);
      const pr = reqs.find((x) => /\/pulls$/.test(x.path));
      assert(pr, "no PR opened");
      for (const s of ["admin-guard", "3/4", "invariant review --reject"])
        assert(pr.body.body.includes(s), `PR body lacks ${s}`);
    } finally {
      await gh.close();
    }
  });
});

await criterion("C13", "no second mining PR, and no PR without new candidates", async () => {
  await withLlm([recordedCandidates(expectedFor("express-app")).content], async (llm) => {
    const dir = minable("express-app", llm.url);
    const gh = await startFakeGitHub({
      openPulls: [{ number: 3, head: { ref: "invariant/mine-20261201", repo: { full_name: "acme/app" } } }],
    });
    try {
      const r = await runAction({
        workspace: dir,
        eventName: "schedule",
        event: scheduleEvent,
        apiUrl: gh.url,
        inputs: { mode: "mine", "llm-api-key": "fake-key", "llm-base-url": llm.url },
      });
      eq(r.code, 0, "exit code");
      eq(
        gh.state.requests.filter((x) => x.method === "POST" && /\/(git\/refs|pulls)$/.test(x.path)).length,
        0,
        "refs or PRs created",
      );
      assert(r.summary.includes("invariant/mine-20261201"), "job summary does not name the open PR");
    } finally {
      await gh.close();
    }
  });
  await withLlm([JSON.stringify({ candidates: [] })], async (llm) => {
    const dir = minable("express-app", llm.url);
    const gh = await startFakeGitHub();
    try {
      const r = await runAction({
        workspace: dir,
        eventName: "schedule",
        event: scheduleEvent,
        apiUrl: gh.url,
        inputs: { mode: "mine", "llm-api-key": "fake-key", "llm-base-url": llm.url },
      });
      eq(r.code, 0, "exit code");
      eq(gh.state.requests.filter((x) => x.method === "POST").length, 0, "POST requests without candidates");
    } finally {
      await gh.close();
    }
  });
});

if (LIVE && process.env.ANTHROPIC_API_KEY) {
  await criterion("C14", "live mining with Anthropic finds the admin guard", async () => {
    const dir = copyFixture("express-app");
    cli(dir, ["init"]);
    const r = await cliAsync(dir, ["mine", "--json"], {
      XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "invariant-xdg-config-")),
    });
    eq(r.code, 0, `exit code (stderr: ${r.stderr.slice(0, 500)})`);
    const outlier = markerLocation(dir, "ref:x1");
    const readCandidate = (id) => parseYaml(readFileSync(join(dir, ".invariant/candidates", `${id}.yml`), "utf8"));
    const found = r.json.candidates
      .filter((c) => c.kind === "guard")
      .find((c) => readCandidate(c.id).guard.guard === "requireAdmin");
    assert(found, `no requireAdmin guard candidate: ${JSON.stringify(r.json.candidates)}`);
    eq([found.holding, found.targets], [3, 4], "support");
    assert(
      found.outliers.some((o) => o.file === outlier.file && o.line === outlier.line),
      "ref:x1 not an outlier",
    );
  });
} else {
  skip("C14", "live mining with Anthropic", "set INVARIANT_LIVE=1 and ANTHROPIC_API_KEY");
}

await criterion("C15", "README documents M2", () => {
  const readme = existsSync(join(REPO_ROOT, "README.md")) ? readFileSync(join(REPO_ROOT, "README.md"), "utf8") : "";
  for (const s of [
    "invariant mine",
    "--facts",
    "--dry-run",
    "invariant review",
    "--accept",
    "--reject",
    "min_support",
    "openai-compatible",
    "api_key_env",
    "mode: mine",
    "llm-api-key",
  ]) {
    assert(readme.includes(s), `README lacks "${s}"`);
  }
});

await criterion("C16", "lint, typecheck, test and a current dist/", () => {
  for (const script of ["lint", "typecheck", "test", "build"])
    eq(sh("pnpm", [script], { cwd: REPO_ROOT }).code, 0, `pnpm ${script}`);
  eq(sh("git", ["diff", "--exit-code", "--", "dist/"], { cwd: REPO_ROOT }).code, 0, "dist/ is not current");
});

finish();
