import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptExpressApp, expressInvariants, writeInvariant } from "../../checker/testing";
import { runStatusCommand } from "./status";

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

describe("runStatusCommand", () => {
  it("prints each invariant with its support and exits 0 when the check fails", async () => {
    expect(await runStatusCommand(root, {})).toBe(0);

    const out = stdout.join("");
    expect(out).toContain("admin-guard [block] violated 3/4 Admin endpoints must check the admin role.");
    expect(out).toContain("(guard: express requireAdmin)");
    expect(out).toContain("no-dangerous-call [block] violated 9/10 child_process.exec must not be used.");
  });

  it("shows the methods of a guard that limits them", async () => {
    const admin = expressInvariants().find((entry) => entry.invariant.id === "admin-guard")?.invariant;
    if (admin?.kind !== "guard") throw new Error("fixtures/express-app has no admin-guard invariant");
    writeInvariant(root, { ...admin, guard: { ...admin.guard, methods: ["GET"] } });

    expect(await runStatusCommand(root, {})).toBe(0);

    expect(stdout.join("")).toContain("(guard: express requireAdmin (methods: GET))");
  });

  it("prints the StatusResult JSON with --json", async () => {
    expect(await runStatusCommand(root, { json: true })).toBe(0);

    const parsed = JSON.parse(stdout.join(""));
    expect(parsed.invariants.map((invariant: { id: string }) => invariant.id).sort()).toEqual(
      expressInvariants()
        .map((entry) => entry.invariant.id)
        .sort(),
    );
    expect(parsed.invariants.every((invariant: { baseline: unknown[] }) => Array.isArray(invariant.baseline))).toBe(
      true,
    );
  });
});
