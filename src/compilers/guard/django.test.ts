import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GuardInvariant } from "../../types";
import { fixtureInvariant, markerLocation, runCompiled } from "../testing";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sample(source: string): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-django-guard-"));
  roots.push(root);
  writeFileSync(join(root, "views.py"), source);
  return root;
}

function invariant(guard = "require_admin"): GuardInvariant {
  return {
    id: "admin-guard",
    kind: "guard",
    language: "python",
    description: "Admin endpoints must check the admin role.",
    scope: ["views.py"],
    severity: "block",
    guard: { framework: "django", guard },
  };
}

describe("compileDjangoGuard", () => {
  it("reports the one unguarded handler of the fixture as a violation", async () => {
    const fixture = fixtureInvariant("django-app", "guard");
    const markerRoot = mkdtempSync(join(tmpdir(), "invariant-django-fixture-"));
    roots.push(markerRoot);
    cpSync(fixture.root, markerRoot, { recursive: true, filter: (src) => !src.endsWith("expected.json") });
    const marker = markerLocation(markerRoot, "ref:x1");

    const { targets, violations } = await runCompiled(fixture.invariant, fixture.root);

    expect(targets).toHaveLength(fixture.expect.targets);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: marker.file, startLine: marker.line },
    ]);
  });

  it("treats a plain view as a handler, with or without a type hint", async () => {
    const root = sample(`@require_admin
def guarded(request):
    return None

def unguarded(request: HttpRequest):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(2);
    expect(violations.map((match) => match.startLine)).toEqual([5]);
  });

  it("counts a @guard decorator as applied", async () => {
    const root = sample(`@require_admin
def guarded(request):
    return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(2);
    expect(violations.map((match) => match.startLine)).toEqual([5]);
  });

  it("counts a @guard(...) decorator as applied", async () => {
    const root = sample(`@require_admin("admin")
def guarded(request):
    return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(2);
    expect(violations.map((match) => match.startLine)).toEqual([5]);
  });

  it("counts a @guard decorator below another decorator as applied", async () => {
    const root = sample(`@require_http_methods(["GET"])
@require_admin
def guarded(request):
    return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(2);
    expect(violations.map((match) => match.startLine)).toEqual([6]);
  });

  it("counts a call to the guard in the body as applied", async () => {
    const root = sample(`def guarded(request):
    require_admin(request)
    return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(2);
    expect(violations.map((match) => match.startLine)).toEqual([5]);
  });

  it("ignores methods of class-based views", async () => {
    const root = sample(`class UsersView:
    def get(self, request):
        return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant(), root);

    expect(targets).toHaveLength(1);
    expect(violations.map((match) => match.startLine)).toEqual([5]);
  });

  it("counts a dotted guard name as applied", async () => {
    const root = sample(`@auth.requireAdmin
def decorated(request):
    return None

def called(request):
    auth.requireAdmin(request)
    return None

def unguarded(request):
    return None
`);

    const { targets, violations } = await runCompiled(invariant("auth.requireAdmin"), root);

    expect(targets).toHaveLength(3);
    expect(violations.map((match) => match.startLine)).toEqual([9]);
  });

  it("reports the first decorator of a decorated handler, or its def line", async () => {
    const root = sample(`@require_http_methods(["GET"])
@csrf_exempt
def decorated(request):
    return None

def plain(request):
    return None
`);

    const { violations } = await runCompiled(invariant(), root);

    expect(violations.map((match) => match.startLine)).toEqual([1, 6]);
  });
});
