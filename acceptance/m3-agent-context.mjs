// Acceptance for docs/milestones/m3-agent-context.md. Run: pnpm build && node acceptance/m3-agent-context.mjs
import { appendFileSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  assert,
  CLI,
  cli,
  commitAll,
  copyFixture,
  criterion,
  eq,
  expectedFor,
  finish,
  REPO_ROOT,
  sh,
  writeInvariant,
} from "./lib.mjs";

const ALL_IDS = ["admin-guard", "no-email-in-logs", "webhook-verified-first", "no-dangerous-call"];
const NEW_ROUTE = '\nrouter.get("/admin/secrets", async (req, res) => {\n  res.json(await db.exportAll());\n});\n';

/** express-app with init, the 4 expected invariants and a full baseline, committed. */
function ready(extra = []) {
  const dir = copyFixture("express-app");
  assert(cli(dir, ["init"]).code === 0, "init failed");
  for (const e of expectedFor("express-app").invariants) writeInvariant(dir, e.invariant);
  for (const inv of extra) writeInvariant(dir, inv);
  const r = cli(dir, ["check", "--update-baseline", ...ALL_IDS, "--json"]);
  assert(r.json, `update-baseline failed: ${r.stderr}`);
  commitAll(dir, "ready");
  return dir;
}

function addUnguardedRoute(dir) {
  appendFileSync(join(dir, "src/routes/admin.js"), NEW_ROUTE);
  return (
    readFileSync(join(dir, "src/routes/admin.js"), "utf8")
      .split("\n")
      .findIndex((l) => l.includes('"/admin/secrets"')) + 1
  );
}

async function withMcp(dir, fn) {
  const client = new Client({ name: "acceptance", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], cwd: dir, stderr: "pipe" }),
  );
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

const call = async (client, name, paths) => {
  const res = await client.callTool({ name, arguments: { paths } });
  return { isError: res.isError === true, text: res.content.map((c) => c.text ?? "").join("") };
};

await criterion("C1", "the MCP server lists exactly two tools with a required paths array", async () => {
  await withMcp(ready(), async (client) => {
    const { tools } = await client.listTools();
    eq(tools.map((t) => t.name).sort(), ["check_files", "invariants_for_files"], "tools");
    for (const t of tools) {
      eq(t.inputSchema.properties?.paths?.type, "array", `${t.name} paths type`);
      eq(t.inputSchema.properties.paths.items?.type, "string", `${t.name} paths items`);
      assert(t.inputSchema.required?.includes("paths"), `${t.name} paths not required`);
    }
  });
});

await criterion("C2", "invariants_for_files returns the invariants whose scope matches", async () => {
  await withMcp(ready(), async (client) => {
    const admin = JSON.parse((await call(client, "invariants_for_files", ["src/routes/admin.js"])).text);
    eq(admin.map((i) => i.id).sort(), [...ALL_IDS].sort(), "for src/routes/admin.js");
    for (const i of admin) {
      for (const k of ["id", "kind", "severity", "description", "scope", "paths"]) assert(k in i, `${i.id} lacks ${k}`);
      eq(i.paths, ["src/routes/admin.js"], `${i.id} paths`);
    }
    const report = JSON.parse((await call(client, "invariants_for_files", ["src/lib/report.js"])).text);
    eq(
      report.map((i) => i.id),
      ["no-dangerous-call"],
      "for src/lib/report.js",
    );
  });
});

await criterion("C3", "check_files reports only the given files, as a partial scan", async () => {
  const dir = ready();
  const line = addUnguardedRoute(dir);
  await withMcp(dir, async (client) => {
    const res = JSON.parse((await call(client, "check_files", ["src/routes/admin.js"])).text);
    eq(res.scan, "partial", "scan");
    eq(res.result, "fail", "result");
    eq(
      res.violations.filter((v) => !v.baselined).map((v) => [v.invariant, v.file, v.line]),
      [["admin-guard", "src/routes/admin.js", line]],
      "new violations",
    );
    assert(
      res.violations.every((v) => v.file === "src/routes/admin.js"),
      "violation from another file",
    );
    assert(
      res.invariants.every((i) => i.status !== "stale"),
      "stale reported in a partial scan",
    );
  });
});

await criterion("C4", "paths outside the repo are refused", async () => {
  const dir = ready();
  symlinkSync("/etc/hostname", join(dir, "escape.js"));
  await withMcp(dir, async (client) => {
    for (const tool of ["invariants_for_files", "check_files"]) {
      for (const p of ["../outside.js", "/etc/passwd", "escape.js"]) {
        const res = await call(client, tool, [p]);
        assert(res.isError, `${tool}(${p}) is not an error`);
        assert(res.text.includes(p), `${tool}(${p}) error does not name the path: ${res.text}`);
      }
    }
  });
});

await criterion("C5", "export-agents writes an idempotent marked section", () => {
  const dir = ready();
  eq(cli(dir, ["export-agents"]).code, 0, "first run exit code");
  const first = readFileSync(join(dir, "AGENTS.md"), "utf8");
  assert(first.includes("<!-- invariant:start -->") && first.includes("<!-- invariant:end -->"), "markers");
  for (const e of expectedFor("express-app").invariants)
    for (const s of [e.invariant.id, e.invariant.kind, e.invariant.description])
      assert(first.includes(s), `section lacks ${s}`);
  assert(first.includes("invariant check --changed"), "instruction missing");
  eq(cli(dir, ["export-agents"]).code, 0, "second run exit code");
  eq(readFileSync(join(dir, "AGENTS.md"), "utf8"), first, "second run changed the file");
  writeFileSync(join(dir, "AGENTS.md"), `# Mine\n\nkeep me\n\n${first}\ntail text\n`);
  cli(dir, ["export-agents"]);
  const kept = readFileSync(join(dir, "AGENTS.md"), "utf8");
  assert(
    kept.startsWith("# Mine\n\nkeep me\n") && kept.trimEnd().endsWith("tail text"),
    "text outside the markers not kept",
  );
  eq(cli(dir, ["export-agents", "--target", "CLAUDE.md"]).code, 0, "--target exit code");
  assert(readFileSync(join(dir, "CLAUDE.md"), "utf8").includes("<!-- invariant:start -->"), "CLAUDE.md not written");
  writeFileSync(join(dir, "AGENTS.md"), "<!-- invariant:start -->\nbroken\n");
  eq(cli(dir, ["export-agents"]).code, 2, "start marker without end marker");
  eq(readFileSync(join(dir, "AGENTS.md"), "utf8"), "<!-- invariant:start -->\nbroken\n", "broken file changed");
});

await criterion("C6", "check --changed scans only the changed files", () => {
  const dir = ready();
  const line = addUnguardedRoute(dir);
  const r = cli(dir, ["check", "--changed", "--json"]);
  eq(r.code, 1, "exit code");
  eq(r.json.scan, "partial", "scan");
  eq(r.json.result, "fail", "result");
  eq(
    r.json.violations.filter((v) => !v.baselined).map((v) => [v.file, v.line]),
    [["src/routes/admin.js", line]],
    "new violations",
  );
  assert(
    r.json.violations.every((v) => v.file === "src/routes/admin.js"),
    "violation from an unchanged file",
  );
  assert(/partial/i.test(r.stderr) && /full/i.test(r.stderr), `stderr notice: ${r.stderr}`);
});

await criterion("C7", "check --changed with no change passes", () => {
  const r = cli(ready(), ["check", "--changed", "--json"]);
  eq(r.code, 0, `exit code (stderr: ${r.stderr})`);
  eq([r.json.scan, r.json.violations, r.json.result], ["partial", [], "pass"], "result");
});

await criterion("C8", "a partial scan never fails for staleness; a full scan does", () => {
  const stale = { ...expectedFor("express-app").invariants[3].invariant, id: "stale-one", scope: ["nowhere/**"] };
  const dir = ready([stale]);
  writeFileSync(join(dir, "src/lib/extra.js"), "export const extra = 2;\n");
  const partial = cli(dir, ["check", "--changed", "--json"]);
  eq(partial.code, 0, `partial exit code (stderr: ${partial.stderr})`);
  assert(
    partial.json.invariants.every((i) => i.status !== "stale"),
    "stale in partial scan",
  );
  const full = cli(dir, ["check", "--json"]);
  eq(full.code, 1, "full exit code");
  eq(full.json.invariants.find((i) => i.id === "stale-one").status, "stale", "full scan status");
});

await criterion("C9", "README documents M3", () => {
  const readme = existsSync(join(REPO_ROOT, "README.md")) ? readFileSync(join(REPO_ROOT, "README.md"), "utf8") : "";
  for (const s of [
    "invariant mcp",
    "claude mcp add",
    "invariants_for_files",
    "check_files",
    "invariant export-agents",
    "--target",
    "invariant check --changed",
    "pre-commit",
  ]) {
    assert(readme.includes(s), `README lacks "${s}"`);
  }
});

await criterion("C10", "lint, typecheck, test and a current dist/", () => {
  for (const script of ["lint", "typecheck", "test", "build"])
    eq(sh("pnpm", [script], { cwd: REPO_ROOT }).code, 0, `pnpm ${script}`);
  eq(sh("git", ["diff", "--exit-code", "--", "dist/"], { cwd: REPO_ROOT }).code, 0, "dist/ is not current");
});

finish();
