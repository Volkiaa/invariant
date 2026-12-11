import { describe, expect, it } from "vitest";
import type { Invariant } from "../types";
import { candidateKey } from "./key";

const NO_DANGEROUS_CALL: Invariant = {
  id: "no-dangerous-call",
  kind: "forbidden",
  language: "js",
  description: "child_process.exec must not be used.",
  scope: ["src/**"],
  severity: "block",
  forbidden: { call: "child_process.exec" },
};

describe("candidateKey", () => {
  it("hashes the canonical JSON of kind, language, scope and the kind's params", () => {
    expect(candidateKey(NO_DANGEROUS_CALL)).toBe(
      "sha256:02daae1f945bd9d9c92df7bd19a444714bc56ea8778bfe70870bae2745388981",
    );
  });

  it("ignores the order of the scope and of the params keys", () => {
    const unsorted: Invariant = {
      ...NO_DANGEROUS_CALL,
      kind: "guard",
      scope: ["src/routes/**", "src/lib/**"],
      guard: { framework: "express", guard: "requireAdmin" },
    };
    const sorted: Invariant = {
      ...unsorted,
      scope: ["src/lib/**", "src/routes/**"],
      guard: { guard: "requireAdmin", framework: "express" },
    };

    expect(candidateKey(unsorted)).toBe(candidateKey(sorted));
  });

  it("ignores the order of the guard methods", () => {
    const guard: Invariant = {
      ...NO_DANGEROUS_CALL,
      kind: "guard",
      guard: { framework: "express", guard: "requireAdmin", methods: ["POST", "DELETE"] },
    };
    const reordered: Invariant = { ...guard, guard: { ...guard.guard, methods: ["DELETE", "POST"] } };

    expect(candidateKey(guard)).toBe(candidateKey(reordered));
  });
});
