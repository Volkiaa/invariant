import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureInvariant, runCompiled } from "../compilers/testing";
import { extract } from "./django";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sample(source: string): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-django-extract-"));
  roots.push(root);
  writeFileSync(join(root, "views.py"), source);
  return root;
}

describe("extract django", () => {
  it("extracts the fixture's handlers at the line that the M1 guard compiler reports", async () => {
    const fixture = fixtureInvariant("django-app", "guard");

    const { handlers = [] } = await extract(fixture.root, []);
    const { targets } = await runCompiled(fixture.invariant, fixture.root);
    const admin = handlers.filter((handler) => handler.file === "shop/admin_views.py");

    expect(admin.map(({ framework, file, line, method, route }) => ({ framework, file, line, method, route }))).toEqual(
      [
        { framework: "django", file: "shop/admin_views.py", line: 7, method: "ANY", route: null },
        { framework: "django", file: "shop/admin_views.py", line: 12, method: "ANY", route: null },
        { framework: "django", file: "shop/admin_views.py", line: 18, method: "ANY", route: null },
      ],
    );
    expect(admin.map(({ file, line }) => ({ file, line }))).toEqual(
      targets.map(({ file, startLine: line }) => ({ file, line })),
    );
    expect(admin.map((handler) => handler.guards)).toEqual([
      ["require_admin", "JsonResponse", "db.all_users"],
      ["require_admin", "db.ban", "JsonResponse"],
      ["JsonResponse", "db.export_all"],
    ]);
  });

  it("lists the handler's calls once in source order", async () => {
    const fixture = fixtureInvariant("django-app", "guard");

    const { handlers = [] } = await extract(fixture.root, []);

    expect(
      handlers.filter((handler) => handler.file === "shop/admin_views.py").map((handler) => handler.calls),
    ).toEqual([
      ["JsonResponse", "db.all_users"],
      ["db.ban", "JsonResponse"],
      ["JsonResponse", "db.export_all"],
    ]);
  });

  it("uses the handler's source, decorators included, as the snippet", async () => {
    const fixture = fixtureInvariant("django-app", "guard");

    const { handlers = [] } = await extract(fixture.root, []);

    expect(handlers.find((handler) => handler.line === 7)?.snippet).toBe(
      '@require_admin\ndef list_users(request):\n    return JsonResponse({"users": db.all_users()})',
    );
  });

  it("cuts a snippet to 20 lines", async () => {
    const body = Array.from({ length: 25 }, (_, i) => `    value_${i} = ${i}`).join("\n");
    const root = sample(`def long_view(request):\n${body}\n`);

    const { handlers, models } = await extract(root, []);

    expect(handlers?.map((handler) => handler.snippet.split("\n").length)).toEqual([20]);
    expect(models).toEqual([]);
  });

  it("reads the method from a require_GET, require_POST or require_http_methods decorator", async () => {
    const root = sample(`from django.views.decorators.http import require_GET, require_POST, require_http_methods

@require_GET
def get_view(request):
    return None

@require_POST
def post_view(request):
    return None

@require_http_methods(["GET", "PUT"])
def both(request):
    return None

def any_view(request):
    return None
`);

    const { handlers = [] } = await extract(root, []);

    expect(handlers?.map((handler) => handler.method)).toEqual(["GET", "POST", "GET, PUT", "ANY"]);
  });

  it("counts a guard called in the handler body", async () => {
    const root = sample(`def called(request):
    require_admin(request)
    return None
`);

    const { handlers = [] } = await extract(root, []);

    expect(handlers?.map((handler) => handler.guards)).toEqual([["require_admin"]]);
  });

  it("ignores functions whose first parameter is not request", async () => {
    const root = sample(`def helper(value, request):
    return None

class View:
    def get(self, request):
        return None
`);

    const { handlers = [] } = await extract(root, []);

    expect(handlers).toEqual([]);
  });

  it("extracts the fields of a django model", async () => {
    const root = sample(`from django.db import models

class User(models.Model):
    email = models.EmailField()
    password = models.CharField(max_length=100)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["email"]

    def clone(self):
        copy = models.User()
        return copy

class Plain:
    email = models.EmailField()
`);

    const { models } = await extract(root, []);

    expect(models).toEqual([{ file: "views.py", line: 3, name: "User", fields: ["email", "password", "created"] }]);
  });
});
