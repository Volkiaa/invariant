import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptExpressApp, expressInvariants, readBaseline, writeInvariant } from "../../checker/testing";
import { markerLocation } from "../../compilers/testing";
import { InvariantError } from "../../errors";
import type { CheckResult, Invariant } from "../../types";
import { runCheckCommand } from "./check";

const ALL_IDS = ["admin-guard", "no-email-in-logs", "webhook-verified-first", "no-dangerous-call"];
const NEW_ROUTE = '\nrouter.get("/admin/secrets", async (req, res) => {\n  res.json(await db.exportAll());\n});\n';

let root: string;
let stdout: string[];

beforeEach(() => {
  root = adoptExpressApp();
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

function git(...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

function commitAll(message: string): void {
  git("add", "-A");
  git("commit", "-q", "-m", message);
}

async function commitBaseline(): Promise<void> {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "fixture");
  commitAll("fixture");
  await runCheckCommand(root, { updateBaseline: ALL_IDS });
  commitAll("baseline");
  stdout.length = 0;
}

function captureStderr(): string[] {
  const stderr: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  return stderr;
}

function appendUnguardedRoute(): number {
  appendFileSync(join(root, "src/routes/admin.js"), NEW_ROUTE);
  const lines = readFileSync(join(root, "src/routes/admin.js"), "utf8").split("\n");
  return lines.findIndex((line) => line.includes('"/admin/secrets"')) + 1;
}

describe("runCheckCommand", () => {
  it("prints one line per violation, the baselined count and the result, and exits 1", async () => {
    const marker = markerLocation(root, "ref:x1");

    expect(await runCheckCommand(root, {})).toBe(1);

    const out = stdout.join("");
    expect(out).toContain(
      `${marker.file}:${marker.line} admin-guard [block] Admin endpoints must check the admin role.`,
    );
    expect(out.match(/ \[block\] /g)).toHaveLength(4);
    expect(out).toContain("Baselined: 0");
    expect(out).toMatch(/Result: fail\n$/);
  });

  it("shows the guard and its methods on a violation line", async () => {
    const admin = expressInvariants().find((entry) => entry.invariant.id === "admin-guard")?.invariant;
    if (admin?.kind !== "guard") throw new Error("fixtures/express-app has no admin-guard invariant");
    writeInvariant(root, { ...admin, guard: { ...admin.guard, methods: ["GET"] } });

    expect(await runCheckCommand(root, {})).toBe(1);

    expect(stdout.join("")).toContain("(guard: express requireAdmin (methods: GET))");
  });

  it("prints only the CheckResult JSON with --json", async () => {
    expect(await runCheckCommand(root, { json: true })).toBe(1);

    expect(JSON.parse(stdout.join(""))).toMatchObject({ scan: "full", result: "fail" });
  });

  it("writes the current violations of each named invariant to the baseline and exits 0", async () => {
    expect(await runCheckCommand(root, { updateBaseline: ["admin-guard"] })).toBe(0);

    expect(stdout.join("")).toBe("admin-guard: 1 entry written\n");
    expect(readBaseline(root).entries.map((entry) => entry.invariant)).toEqual(["admin-guard"]);
  });

  it("prints the updated baseline as JSON with --json", async () => {
    expect(await runCheckCommand(root, { updateBaseline: ["admin-guard"], json: true })).toBe(0);

    const printed = JSON.parse(stdout.join(""));
    expect(printed).toMatchObject({ entries: [{ invariant: "admin-guard" }] });
    expect(printed).toEqual(readBaseline(root));
  });

  it("exits 2 for an unknown id and writes nothing", async () => {
    const before = readFileSync(join(root, ".invariant/baseline.json"), "utf8");

    await expect(runCheckCommand(root, { updateBaseline: ["admin-guard", "no-such-id"] })).rejects.toThrow(
      InvariantError,
    );

    expect(readFileSync(join(root, ".invariant/baseline.json"), "utf8")).toBe(before);
  });
});

describe("runCheckCommand --changed", () => {
  it("scans only the changed file, prints the partial notice and exits 1", async () => {
    await commitBaseline();
    const line = appendUnguardedRoute();
    const stderr = captureStderr();

    expect(await runCheckCommand(root, { changed: true, json: true })).toBe(1);

    const result: CheckResult = JSON.parse(stdout.join(""));
    expect([result.scan, result.result]).toEqual(["partial", "fail"]);
    expect(
      result.violations
        .filter((violation) => !violation.baselined)
        .map((violation) => [violation.file, violation.line]),
    ).toEqual([["src/routes/admin.js", line]]);
    expect(result.violations.every((violation) => violation.file === "src/routes/admin.js")).toBe(true);
    expect(stderr.join("")).toBe("Partial scan of 1 changed files; CI scans the full repository.\n");
  });

  it("passes a partial scan when nothing changed", async () => {
    await commitBaseline();
    const stderr = captureStderr();

    expect(await runCheckCommand(root, { changed: true, json: true })).toBe(0);

    expect(JSON.parse(stdout.join(""))).toMatchObject({ scan: "partial", result: "pass", violations: [] });
    expect(stderr.join("")).toContain("Partial scan of 0 changed files");
  });

  it("does not fail a partial scan on a stale invariant, and a full check still does", async () => {
    await commitBaseline();
    const stale: Invariant = {
      id: "stale-one",
      kind: "forbidden",
      language: "js",
      description: "child_process.exec must not be used.",
      scope: ["nowhere/**"],
      severity: "block",
      forbidden: { call: "child_process.exec" },
    };
    writeInvariant(root, stale);
    commitAll("stale");
    writeFileSync(join(root, "src/lib/extra.js"), "export const extra = 2;\n");
    captureStderr();

    expect(await runCheckCommand(root, { changed: true, json: true })).toBe(0);
    const partial: CheckResult = JSON.parse(stdout.join(""));
    expect([partial.scan, partial.result]).toEqual(["partial", "pass"]);
    expect(partial.invariants.some((invariant) => invariant.status === "stale")).toBe(false);

    stdout.length = 0;
    expect(await runCheckCommand(root, { json: true })).toBe(1);
    const full: CheckResult = JSON.parse(stdout.join(""));
    expect(
      full.invariants.filter((invariant) => invariant.id === "stale-one").map((invariant) => invariant.status),
    ).toEqual(["stale"]);
  });
});
