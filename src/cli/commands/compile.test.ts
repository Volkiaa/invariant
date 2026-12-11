import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { InvariantFileError } from "../../errors";
import { runCompileCommand } from "./compile";
import { runInit } from "./init";

const ADMIN_GUARD = `id: admin-guard
kind: guard
language: js
description: Admin endpoints must check the admin role.
scope: ["src/routes/admin.js"]
severity: block
guard: { framework: express, guard: requireAdmin }
`;

let root: string;
let stdout: string[];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "invariant-compile-"));
  stdout = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
  await runInit(root);
  stdout.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function writeAdminGuard(text = ADMIN_GUARD): void {
  writeFileSync(join(root, ".invariant/invariants/admin-guard.yml"), text);
}

describe("runCompileCommand", () => {
  it("prints the target rule and the violation rule of one invariant", async () => {
    writeAdminGuard();

    expect(await runCompileCommand(root, "admin-guard")).toBe(0);

    const doc = parseYaml(stdout.join(""));
    expect(doc.rules.map((rule: { id: string }) => rule.id)).toEqual(["admin-guard.target", "admin-guard.violation"]);
    expect(doc.rules[1].message).toBe("admin-guard: Admin endpoints must check the admin role.");
    expect(stdout.join("")).not.toMatch(/[&*]a\d\b/);
  });

  it("prints a guard restricted to the listed methods", async () => {
    writeAdminGuard(
      ADMIN_GUARD.replace(
        "guard: { framework: express, guard: requireAdmin }",
        "guard: { framework: express, guard: requireAdmin, methods: [POST] }",
      ),
    );

    expect(await runCompileCommand(root, "admin-guard")).toBe(0);

    const doc = parseYaml(stdout.join(""));
    expect(doc.rules[0].patterns).toContainEqual({
      "metavariable-regex": { metavariable: "$METHOD", regex: "^(post)$" },
    });
  });

  it("throws for an id that no invariant file declares", async () => {
    writeAdminGuard();

    await expect(runCompileCommand(root, "no-such-id")).rejects.toThrow("unknown invariant no-such-id");
  });

  it("names the file and the field of an invalid invariant file", async () => {
    writeAdminGuard(`${ADMIN_GUARD}colour: red\n`);

    const err = await runCompileCommand(root, "admin-guard").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(InvariantFileError);
    expect((err as InvariantFileError).file).toBe(".invariant/invariants/admin-guard.yml");
    expect((err as InvariantFileError).field).toBe("colour");
  });
});
