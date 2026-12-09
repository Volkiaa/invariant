import { describe, expect, it } from "vitest";
import { expressInvariants } from "./checker/testing";
import { invariantsForPath, isExcluded, matchesScope } from "./scope";

describe("matchesScope", () => {
  it("matches a file below a `**` scope, but not the directory itself", () => {
    expect([
      matchesScope("src/routes/admin.js", ["src/routes/**"], []),
      matchesScope("src/routes/nested/x.js", ["src/routes/**"], []),
      matchesScope("src/routes", ["src/routes/**"], []),
    ]).toEqual([true, true, false]);
  });

  it("matches every file below src/**", () => {
    expect([matchesScope("src/lib/report.js", ["src/**"], []), matchesScope("src/a/b/c.js", ["src/**"], [])]).toEqual([
      true,
      true,
    ]);
  });

  it("matches dot segments with `**` and `*`", () => {
    expect([
      matchesScope("src/.hidden/a.js", ["src/**"], []),
      matchesScope("src/.x.js", ["src/**"], []),
      matchesScope("src/.x.js", ["src/*.js"], []),
    ]).toEqual([true, true, true]);
  });

  it("matches one character with `?`, but not across a slash", () => {
    expect([
      matchesScope("src/a.js", ["src/?.js"], []),
      matchesScope("src/ab.js", ["src/?.js"], []),
      matchesScope("src/x", ["src?x"], []),
    ]).toEqual([true, false, false]);
  });

  it("matches zero directories for a leading `**/`", () => {
    expect([matchesScope("c.js", ["**/c.js"], []), matchesScope("src/a/c.js", ["**/c.js"], [])]).toEqual([true, true]);
  });

  it("matches a literal path only exactly", () => {
    expect([
      matchesScope("src/routes/admin.js", ["src/routes/admin.js"], []),
      matchesScope("src/routes/adminXjs", ["src/routes/admin.js"], []),
      matchesScope("src/routes/users.js", ["src/routes/admin.js"], []),
    ]).toEqual([true, false, false]);
  });

  it("rejects a path that an exclude glob matches", () => {
    expect([
      matchesScope("src/routes/admin.js", ["src/routes/**"], ["src/routes/**"]),
      matchesScope("src/routes/admin.js", ["src/routes/**"], ["node_modules/**"]),
      isExcluded("node_modules/pkg/index.js", ["node_modules/**"]),
    ]).toEqual([false, true, true]);
  });
});

describe("invariantsForPath", () => {
  const invariants = expressInvariants().map((entry) => entry.invariant);
  const idsFor = (path: string, exclude: string[]) =>
    invariantsForPath(invariants, path, exclude).map((invariant) => invariant.id);

  it("returns the invariants whose scope matches the path, after exclude", () => {
    expect(idsFor("src/routes/admin.js", [])).toEqual([
      "admin-guard",
      "no-email-in-logs",
      "webhook-verified-first",
      "no-dangerous-call",
    ]);
    expect(idsFor("src/lib/report.js", [])).toEqual(["no-dangerous-call"]);
    expect(idsFor("src/lib/report.js", ["node_modules/**"])).toEqual(["no-dangerous-call"]);
    expect(idsFor("src/lib/report.js", ["src/lib/**"])).toEqual([]);
  });
});
