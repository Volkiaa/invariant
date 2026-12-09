import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GuardInvariant } from "../types";
import { fixtureInvariant, markerLocation, runCompiledAll } from "./testing";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("two guard invariants for one framework in one config", () => {
  it.each([
    { fixture: "django-app", scope: "shop/webhook_views.py", guard: "verify_signature", targets: 2 },
    { fixture: "express-app", scope: "src/routes/webhooks.js", guard: "verifySignature", targets: 2 },
  ])(
    "$fixture: each invariant reports only its own unguarded handlers",
    async ({ fixture: name, scope, guard, targets }) => {
      const fixture = fixtureInvariant(name, "guard");
      const admin = fixture.invariant as GuardInvariant;
      const webhooks: GuardInvariant = {
        ...admin,
        id: "webhook-guard",
        description: "Webhook endpoints must verify the request signature.",
        scope: [scope],
        guard: { framework: admin.guard.framework, guard },
      };
      const markerCopy = mkdtempSync(join(tmpdir(), "invariant-two-guards-"));
      roots.push(markerCopy);
      cpSync(fixture.root, markerCopy, { recursive: true, filter: (src) => !src.endsWith("expected.json") });
      const marker = markerLocation(markerCopy, "ref:x1");

      const results = await runCompiledAll([admin, webhooks], fixture.root);

      expect(
        results.map(({ invariant, targets: found, violations }) => ({
          id: invariant.id,
          targets: found.length,
          violations: violations.map(({ file, startLine }) => ({ file, startLine })),
        })),
      ).toEqual([
        {
          id: "admin-guard",
          targets: fixture.expect.targets,
          violations: [{ file: marker.file, startLine: marker.line }],
        },
        { id: "webhook-guard", targets, violations: [] },
      ]);
    },
  );
});
