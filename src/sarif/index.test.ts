import { describe, expect, it } from "vitest";
import type { CheckResult, Invariant, Severity, Violation } from "../types";
import { toSarif } from "./index";

const adminGuard: Invariant = {
  id: "admin-guard",
  kind: "forbidden",
  language: "js",
  description: "Admin endpoints must check the admin role.",
  scope: ["src/routes/admin.js"],
  severity: "block",
  forbidden: { call: "child_process.exec" },
};

const staleInvariant: Invariant = {
  id: "no-dangerous-call",
  kind: "forbidden",
  language: "js",
  description: "No shell calls.",
  scope: ["src/legacy.js"],
  severity: "block",
  forbidden: { call: "child_process.exec" },
};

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

function checkResult(violations: Violation[]): CheckResult {
  return {
    scan: "full",
    result: "fail",
    invariants: [
      {
        id: "admin-guard",
        kind: "forbidden",
        severity: "block",
        status: "violated",
        targets: 4,
        holding: 3,
        description: adminGuard.description,
      },
      {
        id: "no-dangerous-call",
        kind: "forbidden",
        severity: "block",
        status: "stale",
        targets: 0,
        holding: 0,
        description: staleInvariant.description,
      },
    ],
    violations,
    resolved_baseline: [],
  };
}

describe("toSarif", () => {
  it("gives one result for the new violation and none for the baselined one", () => {
    const log = toSarif(
      checkResult([
        violation({}),
        violation({ file: "src/routes/users.js", line: 31, fingerprint: "sha256:old", baselined: true }),
      ]),
      [adminGuard, staleInvariant],
    );

    expect(log).toEqual({
      version: "2.1.0",
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      runs: [
        {
          tool: {
            driver: {
              name: "invariant",
              informationUri: "https://github.com/Volkiaa/invariant",
              rules: [
                {
                  id: "admin-guard",
                  shortDescription: { text: "Admin endpoints must check the admin role." },
                  properties: { tags: ["security", "forbidden"] },
                },
              ],
            },
          },
          results: [
            {
              ruleId: "admin-guard",
              level: "error",
              message: { text: "Admin endpoints must check the admin role." },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "src/routes/admin.js" },
                    region: { startLine: 22 },
                  },
                },
              ],
              partialFingerprints: { "invariantFingerprint/v1": "sha256:new" },
            },
          ],
        },
      ],
    });
  });

  it.each([
    ["block", "error"],
    ["warn", "warning"],
  ] satisfies [Severity, string][])("maps severity %s to level %s", (severity, level) => {
    const log = toSarif(checkResult([violation({ severity })]), [adminGuard]);

    expect(log.runs[0]?.results.map((r) => r.level)).toEqual([level]);
  });

  it("gives a run with no results for an empty result", () => {
    const log = toSarif({ scan: "full", result: "pass", invariants: [], violations: [], resolved_baseline: [] }, [
      adminGuard,
      staleInvariant,
    ]);

    expect(log.runs[0]).toEqual({
      tool: { driver: { name: "invariant", informationUri: "https://github.com/Volkiaa/invariant", rules: [] } },
      results: [],
    });
  });
});
