import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptExpressApp, readBaseline } from "../../checker/testing";
import { markerLocation } from "../../compilers/testing";
import { InvariantError } from "../../errors";
import { runCheckCommand } from "./check";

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

  it("prints only the CheckResult JSON with --json", async () => {
    expect(await runCheckCommand(root, { json: true })).toBe(1);

    expect(JSON.parse(stdout.join(""))).toMatchObject({ scan: "full", result: "fail" });
  });

  it("writes the current violations of each named invariant to the baseline and exits 0", async () => {
    expect(await runCheckCommand(root, { updateBaseline: ["admin-guard"] })).toBe(0);

    expect(stdout.join("")).toBe("admin-guard: 1 entry written\n");
    expect(readBaseline(root).entries.map((entry) => entry.invariant)).toEqual(["admin-guard"]);
  });

  it("exits 2 for an unknown id and writes nothing", async () => {
    const before = readFileSync(join(root, ".invariant/baseline.json"), "utf8");

    await expect(runCheckCommand(root, { updateBaseline: ["admin-guard", "no-such-id"] })).rejects.toThrow(
      InvariantError,
    );

    expect(readFileSync(join(root, ".invariant/baseline.json"), "utf8")).toBe(before);
  });
});
