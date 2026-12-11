import { describe, expect, it } from "vitest";
import { HTTP_METHODS } from "../types";
import { SYSTEM_PROMPT } from "./prompt";

describe("SYSTEM_PROMPT", () => {
  it("documents guard.methods with the full HTTP method list", () => {
    expect(SYSTEM_PROMPT).toContain("guard.methods");
    expect(SYSTEM_PROMPT).toContain(HTTP_METHODS.join(", "));
    expect(SYSTEM_PROMPT).toContain("Do not set methods for django");
  });

  it("requires at least 2 targets in a scope", () => {
    expect(SYSTEM_PROMPT).toContain("A candidate needs at least 2 targets in its scope");
  });
});
