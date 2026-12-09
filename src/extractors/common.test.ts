import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureInvariant, markerLocation, REPO_ROOT } from "../compilers/testing";
import { extract } from "./common";

const EXCLUDE = ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"];
const FIXTURES = ["express-app", "fastify-app", "nextjs-app", "django-app", "fastapi-app"];

let roots: string[] = [];

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-common-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

/** A copy of a fixture as the miner sees it: without `expected.json`, which holds the markers itself. */
function fixtureCopy(fixture: string): string {
  const root = repo({});
  cpSync(join(REPO_ROOT, "fixtures", fixture), root, { recursive: true });
  rmSync(join(root, "expected.json"));
  return root;
}

function invariantCalls(fixture: string): string[] {
  const order = fixtureInvariant(fixture, "order").invariant;
  const forbidden = fixtureInvariant(fixture, "forbidden").invariant;
  if (order.kind !== "order" || forbidden.kind !== "forbidden") {
    throw new Error(`fixtures/${fixture} has no order and forbidden invariant`);
  }
  return [order.order.first, order.order.then, forbidden.forbidden.call];
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("extract", () => {
  it.each(FIXTURES)("finds the ref:x2 sink and the invariant calls of %s", async (fixture) => {
    const root = fixtureCopy(fixture);

    const facts = await extract(root, EXCLUDE);

    const at = markerLocation(root, "ref:x2");
    const sink = facts.sinks?.find((fact) => fact.file === at.file && fact.line === at.line);
    expect(sink?.catalog).toBe("log");
    expect(sink?.fields).toContain("email");
    expect(sink?.snippet).toContain("ref:x2");
    expect((facts.calls ?? []).map((call) => call.callee)).toEqual(expect.arrayContaining(invariantCalls(fixture)));
  });

  it("lists a callee that occurs twice and a dangerous callee that occurs once", async () => {
    const root = repo({ "src/app.js": "check(a);\ncheck(b);\neval(c);\nunique(d);\n" });

    const facts = await extract(root, []);

    expect(facts.calls).toEqual([
      { callee: "check", count: 2, files: ["src/app.js"] },
      { callee: "eval", count: 1, files: ["src/app.js"] },
    ]);
  });

  it("lists a subprocess call only when it passes shell=True", async () => {
    const root = repo({
      "app/run.py": 'import subprocess\n\nsubprocess.run("ls", shell=True)\nsubprocess.check_output("ls")\n',
    });

    const facts = await extract(root, []);

    expect(facts.calls).toEqual([{ callee: "subprocess.run", count: 1, files: ["app/run.py"] }]);
  });

  it("keeps the field names read in the arguments of a sink, deduplicated and sorted", async () => {
    const root = repo({
      "src/log.js":
        'logger.info(user.email, user["email"]);\nlogger.warn(other.email, account["id"]);\nhelper(user.email);\n',
    });

    const facts = await extract(root, []);

    expect((facts.sinks ?? []).map((sink) => sink.fields)).toEqual([["email"], ["email", "id"]]);
  });

  it("keeps every line of a multi-line call", async () => {
    const args = Array.from({ length: 24 }, (_, index) => `  "line ${index}",`).join("\n");
    const root = repo({ "src/log.js": `logger.info(\n${args}\n);\n` });

    const facts = await extract(root, []);

    const snippet = (facts.sinks ?? [])[0]?.snippet.split("\n") ?? [];
    expect(snippet).toHaveLength(26);
    expect(snippet[0]).toBe("logger.info(");
    expect(snippet[25]).toBe(");");
  });

  it("gives no fact for a file with no sink and no frequent call", async () => {
    const facts = await extract(fixtureCopy("express-app"), EXCLUDE);

    expect((facts.sinks ?? []).map((sink) => sink.snippet).join("\n")).not.toContain("INVARIANT_SENTINEL_NOT_A_FACT");
    expect((facts.sinks ?? []).filter((sink) => sink.file === "src/lib/unused.js")).toEqual([]);
    expect((facts.calls ?? []).filter((call) => call.files.includes("src/lib/unused.js"))).toEqual([]);
  });
});
