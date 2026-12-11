import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeBaseline } from "../baseline";
import { markerLocation } from "../compilers/testing";
import { InvariantError } from "../errors";
import type { Invariant, Violation } from "../types";
import { runCheck, runStatus } from "./index";
import { adoptExpressApp, adoptFastapiApp, expressInvariants, readBaseline, writeInvariant } from "./testing";

let root: string;

function fixtureInvariant(id: string): Invariant {
  const entry = expressInvariants().find((item) => item.invariant.id === id);
  if (!entry) throw new Error(`fixtures/express-app/expected.json has no ${id}`);
  return entry.invariant;
}

beforeEach(() => {
  root = adoptExpressApp();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("runCheck", () => {
  it("finds the expected violations and support of the express fixture", async () => {
    const result = await runCheck({ root });
    const expected = expressInvariants();

    expect(result.scan).toBe("full");
    expect(result.result).toBe("fail");
    expect(result.invariants.map((invariant) => invariant.id)).toEqual(
      expected.map((entry) => entry.invariant.id).sort(),
    );
    for (const entry of expected) {
      const invariant = result.invariants.find((item) => item.id === entry.invariant.id);
      expect({ status: invariant?.status, targets: invariant?.targets, holding: invariant?.holding }).toEqual({
        status: "violated",
        targets: entry.expect.targets,
        holding: entry.expect.holding,
      });
      expect(
        result.violations
          .filter((violation) => violation.invariant === entry.invariant.id)
          .map((violation) => ({ file: violation.file, line: violation.line })),
      ).toEqual([markerLocation(root, entry.expect.outliers[0] as string)]);
    }
  });

  it("checks only the invariants named by ids", async () => {
    const result = await runCheck({ root, ids: ["admin-guard"] });

    expect(result.invariants.map((invariant) => invariant.id)).toEqual(["admin-guard"]);
    expect(result.violations.map((violation) => violation.invariant)).toEqual(["admin-guard"]);
  });

  it("checks the given invariants instead of the project's", async () => {
    const result = await runCheck({ root, invariants: [fixtureInvariant("admin-guard")] });

    expect(result.invariants.map((item) => item.id)).toEqual(["admin-guard"]);
  });

  it("rejects an id that no invariant has", async () => {
    await expect(runCheck({ root, ids: ["no-such-id"] })).rejects.toThrow(InvariantError);
    await expect(runCheck({ root, ids: ["no-such-id"] })).rejects.toThrow(/no-such-id/);
  });

  it("counts a partial scan over the given files only and reports no stale invariant", async () => {
    const result = await runCheck({ root, files: ["src/routes/users.js"] });

    expect(result.scan).toBe("partial");
    expect(result.result).toBe("fail");
    expect(result.invariants.find((invariant) => invariant.id === "admin-guard")).toMatchObject({
      status: "ok",
      targets: 0,
      holding: 0,
    });
    expect(result.violations.map((violation) => ({ invariant: violation.invariant, file: violation.file }))).toEqual([
      { invariant: "no-email-in-logs", file: "src/routes/users.js" },
    ]);
  });

  it("leaves baseline entries of unscanned files unresolved in a partial scan", async () => {
    writeBaseline(root, {
      version: 1,
      entries: [{ invariant: "no-dangerous-call", file: "src/lib/report.js", line: 5, fingerprint: "sha256:gone" }],
    });

    const full = await runCheck({ root });
    expect(full.resolved_baseline).toEqual([
      { invariant: "no-dangerous-call", file: "src/lib/report.js", fingerprint: "sha256:gone" },
    ]);

    const partial = await runCheck({ root, files: ["src/routes/users.js"] });
    expect(partial.resolved_baseline).toEqual([]);
  });

  it("marks a violation that is in the baseline as baselined", async () => {
    const first = await runCheck({ root });
    const violation = first.violations.find((item) => item.invariant === "admin-guard") as Violation;
    writeBaseline(root, {
      version: 1,
      entries: [
        {
          invariant: violation.invariant,
          file: violation.file,
          line: violation.line,
          fingerprint: violation.fingerprint,
        },
      ],
    });

    const second = await runCheck({ root });

    expect(second.violations.filter((item) => item.invariant === "admin-guard")).toEqual([
      { ...violation, baselined: true },
    ]);
    expect(second.result).toBe("fail");
  });

  it("does not fail on a warn violation", async () => {
    writeInvariant(root, { ...fixtureInvariant("admin-guard"), severity: "warn" });

    const result = await runCheck({ root, ids: ["admin-guard"] });

    expect(result.violations.map((violation) => violation.severity)).toEqual(["warn"]);
    expect(result.result).toBe("pass");
  });

  it.each(["block", "warn"] as const)("fails a full scan on a stale %s invariant", async (severity) => {
    writeInvariant(root, {
      ...fixtureInvariant("admin-guard"),
      severity,
      scope: ["src/no-such-dir/**"],
    });

    const result = await runCheck({ root, ids: ["admin-guard"] });

    expect(result.invariants).toEqual([
      {
        id: "admin-guard",
        kind: "guard",
        severity,
        status: "stale",
        targets: 0,
        holding: 0,
        description: "Admin endpoints must check the admin role.",
        guard: { framework: "express", guard: "requireAdmin" },
      },
    ]);
    expect(result.result).toBe("fail");
  });

  it("reports only the FastAPI handler without the imported alias guard", async () => {
    const fastapi = adoptFastapiApp(
      {
        "app/api/deps.py": `from typing import Annotated
from fastapi import Depends


def get_current_user():
    ...


CurrentUser = Annotated[object, Depends(get_current_user)]
`,
        "app/api/routes/items.py": `from fastapi import APIRouter

from app.api.deps import CurrentUser

router = APIRouter(prefix="/items")


@router.get("/")
def read_items(current_user: CurrentUser):
    return db.list_items()


@router.get("/public")
def read_public():
    return db.public_items()
`,
      },
      {
        id: "items-auth",
        kind: "guard",
        language: "python",
        description: "Item endpoints must authenticate the user.",
        scope: ["app/api/routes/items.py"],
        severity: "block",
        guard: { framework: "fastapi", guard: "get_current_user" },
      },
    );

    try {
      const result = await runCheck({ root: fastapi });

      expect(result.result).toBe("fail");
      expect(result.invariants.map(({ status, targets, holding }) => ({ status, targets, holding }))).toEqual([
        { status: "violated", targets: 2, holding: 1 },
      ]);
      expect(result.violations.map(({ file, line }) => ({ file, line }))).toEqual([
        { file: "app/api/routes/items.py", line: 13 },
      ]);
    } finally {
      rmSync(fastapi, { recursive: true, force: true });
    }
  });
});

describe("runStatus", () => {
  it("lists each invariant with its own baseline entries", async () => {
    const first = await runCheck({ root });
    const violation = first.violations.find((item) => item.invariant === "admin-guard") as Violation;
    writeBaseline(root, {
      version: 1,
      entries: [
        {
          invariant: violation.invariant,
          file: violation.file,
          line: violation.line,
          fingerprint: violation.fingerprint,
        },
      ],
    });

    const status = await runStatus(root);

    expect(status.invariants.map((invariant) => invariant.id)).toEqual(
      expressInvariants()
        .map((entry) => entry.invariant.id)
        .sort(),
    );
    expect(status.invariants.find((invariant) => invariant.id === "admin-guard")).toMatchObject({
      status: "violated",
      targets: 4,
      baseline: [{ file: violation.file, line: violation.line, fingerprint: violation.fingerprint }],
    });
    expect(status.invariants.find((invariant) => invariant.id === "no-dangerous-call")?.baseline).toEqual([]);
    expect(readBaseline(root).entries).toHaveLength(1);
  });
});
