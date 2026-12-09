import { describe, expect, it } from "vitest";
import type { CheckResult, InvariantResult, Violation } from "../types";
import { botComments, commentedFingerprints, inlineComments, outsideDiff, summaryBody } from "./comments";

const ADMIN_DESCRIPTION = "Admin endpoints must check the admin role.";

function invariantResult(fields: Partial<InvariantResult>): InvariantResult {
  return {
    id: "admin-guard",
    kind: "forbidden",
    severity: "block",
    status: "violated",
    targets: 4,
    holding: 3,
    description: ADMIN_DESCRIPTION,
    ...fields,
  };
}

function violation(fields: Partial<Violation>): Violation {
  return {
    invariant: "admin-guard",
    file: "src/routes/admin.js",
    line: 22,
    fingerprint: "sha256:new",
    severity: "block",
    baselined: false,
    ...fields,
  };
}

function checkResult(invariants: InvariantResult[], violations: Violation[]): CheckResult {
  return {
    scan: "full",
    result: invariants.some((invariant) => invariant.status !== "ok") ? "fail" : "pass",
    invariants,
    violations,
    resolved_baseline: [],
  };
}

describe("inlineComments", () => {
  it("writes the invariant id, the severity, the description and the fingerprint marker", () => {
    const added = new Map([["src/routes/admin.js", new Set([22])]]);
    const comments = inlineComments(
      checkResult([invariantResult({})], [violation({})]),
      added,
      commentedFingerprints([]),
    );

    expect(comments).toEqual([
      {
        path: "src/routes/admin.js",
        line: 22,
        side: "RIGHT",
        body: [
          "**`admin-guard`** found a new violation (severity `block`).",
          "",
          ADMIN_DESCRIPTION,
          "",
          "<!-- invariant:fp=sha256:new -->",
          "",
        ].join("\n"),
      },
    ]);
  });

  it("skips a baselined violation, a line outside the diff and a fingerprint that already has a comment", () => {
    const added = new Map([["src/routes/admin.js", new Set([22])]]);
    const comments = inlineComments(
      checkResult(
        [invariantResult({})],
        [
          violation({}),
          violation({ fingerprint: "sha256:baselined", baselined: true }),
          violation({ file: "src/routes/users.js", line: 31, fingerprint: "sha256:elsewhere" }),
          violation({ fingerprint: "sha256:seen" }),
        ],
      ),
      added,
      commentedFingerprints(["<!-- invariant:fp=sha256:seen -->"]),
    );

    expect(comments.map((comment) => [comment.path, comment.line])).toEqual([["src/routes/admin.js", 22]]);
  });
});

describe("commentedFingerprints", () => {
  it("collects the fingerprint marker of each body", () => {
    const found = commentedFingerprints([
      "first\n<!-- invariant:fp=sha256:one -->\n",
      "a body without a marker",
      "<!-- invariant:fp=sha256:two -->",
    ]);

    expect([...found]).toEqual(["sha256:one", "sha256:two"]);
  });

  it("ignores a marker that is not at the end of the body", () => {
    const found = commentedFingerprints([
      "description <!-- invariant:fp=sha256:planted -->\n\n<!-- invariant:fp=sha256:own -->\n",
    ]);

    expect([...found]).toEqual(["sha256:own"]);
  });
});

describe("outsideDiff", () => {
  it("keeps the new violations that no added line carries", () => {
    const added = new Map([["src/routes/admin.js", new Set([22])]]);
    const outside = outsideDiff(
      [
        violation({}),
        violation({ fingerprint: "sha256:baselined", baselined: true }),
        violation({ file: "src/routes/users.js", line: 31, fingerprint: "sha256:elsewhere" }),
      ],
      added,
    );

    expect(outside.map((entry) => [entry.file, entry.line])).toEqual([["src/routes/users.js", 31]]);
  });
});

describe("summaryBody", () => {
  it("lists the result table, the new violations outside the diff and the stale invariants", () => {
    const body = summaryBody(
      checkResult(
        [
          invariantResult({}),
          invariantResult({ id: "no-email-in-logs", targets: 5, holding: 4 }),
          invariantResult({
            id: "no-dangerous-call",
            status: "stale",
            targets: 0,
            holding: 0,
            description: "No shell calls.",
          }),
        ],
        [],
      ),
      [violation({ invariant: "no-email-in-logs", file: "src/routes/users.js", line: 31 })],
    );

    expect(body).toBe(
      [
        "## Invariant check: fail",
        "",
        "| Invariant | Status | Targets | Holding |",
        "| --- | --- | --- | --- |",
        "| `admin-guard` | violated | 4 | 3 |",
        "| `no-email-in-logs` | violated | 5 | 4 |",
        "| `no-dangerous-call` | stale | 0 | 0 |",
        "",
        "### New violations outside this diff",
        "",
        "- `no-email-in-logs` at `src/routes/users.js:31`",
        "",
        "### Stale invariants",
        "",
        "- `no-dangerous-call`: No shell calls.",
        "",
      ].join("\n"),
    );
  });

  it("does not say that every invariant holds when a warn invariant is violated", () => {
    const warned = invariantResult({ status: "violated", severity: "warn" });
    const result = { ...checkResult([warned], [violation({ severity: "warn" })]), result: "pass" as const };
    const body = summaryBody(result, []);

    expect(body).not.toContain("All invariants hold.");
  });

  it("says that every invariant holds when the result is pass", () => {
    const body = summaryBody(checkResult([invariantResult({ status: "ok", holding: 4 })], []), []);

    expect(body).toBe(
      [
        "## Invariant check: pass",
        "",
        "| Invariant | Status | Targets | Holding |",
        "| --- | --- | --- | --- |",
        "| `admin-guard` | ok | 4 | 4 |",
        "",
        "All invariants hold.",
        "",
      ].join("\n"),
    );
  });
});

describe("botComments", () => {
  it("keeps only the comments of bot accounts", () => {
    const bot = { id: 1, user: { type: "Bot" } };
    const human = { id: 2, user: { type: "User" } };
    const deleted = { id: 3, user: null };

    expect(botComments([bot, human, deleted])).toEqual([bot]);
  });
});
