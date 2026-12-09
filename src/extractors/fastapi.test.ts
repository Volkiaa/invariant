import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureInvariant, runCompiled } from "../compilers/testing";
import type { HandlerFact } from "../types";
import { extract } from "./fastapi";

const FASTAPI_APP = join(import.meta.dirname, "../../fixtures/fastapi-app");

let roots: string[] = [];

function copyFixture(): string {
  return tempRoot((root) =>
    cpSync(FASTAPI_APP, root, { recursive: true, filter: (p) => !p.endsWith("expected.json") }),
  );
}

function repo(files: Record<string, string>): string {
  return tempRoot((root) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
    }
  });
}

function tempRoot(fill: (root: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-fastapi-facts-"));
  roots.push(root);
  fill(root);
  return root;
}

function inFile(handlers: HandlerFact[], file: string): HandlerFact[] {
  return handlers.filter((handler) => handler.file === file);
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("extract", () => {
  it("extracts the fixture's admin handlers at the line the guard compiler reports", async () => {
    const root = copyFixture();
    const { invariant } = fixtureInvariant("fastapi-app", "guard");
    const { targets } = await runCompiled(invariant, root);
    const handlers = inFile((await extract(root, [])).handlers ?? [], "app/routes/admin.py");

    expect(targets.map((target) => target.startLine)).toEqual(handlers.map((handler) => handler.line));
    expect(handlers.map((handler) => [handler.framework, handler.line, handler.method, handler.route])).toEqual([
      ["fastapi", 9, "GET", "/admin/users"],
      ["fastapi", 14, "POST", "/admin/users/{user_id}/ban"],
      ["fastapi", 20, "DELETE", "/admin/users/{user_id}"],
      ["fastapi", 26, "GET", "/admin/export"],
    ]);
    expect(handlers.map((handler) => handler.guards)).toEqual([
      ["require_admin", "db.all_users"],
      ["require_admin", "db.ban"],
      ["require_admin", "db.remove"],
      ["db.export_all"],
    ]);
  });

  it("lists the dotted callees of a handler body deduplicated and in source order", async () => {
    const handlers = (await extract(copyFixture(), [])).handlers ?? [];

    expect(inFile(handlers, "app/routes/users.py")[0]?.calls).toEqual(["db.create_user", "logger.info"]);
    expect(inFile(handlers, "app/routes/webhooks.py")[0]?.calls).toEqual([
      "request.body",
      "verify_signature",
      "json.loads",
    ]);
  });

  it("keeps the handler source with its decorator as the snippet", async () => {
    const body = Array.from({ length: 30 }, (_, index) => `    value_${index} = ${index}`).join("\n");
    const root = repo({
      "app/long.py": `from fastapi import APIRouter

router = APIRouter()


@router.get("/long")
def long_handler():
${body}
`,
    });
    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.snippet.split("\n")).toEqual([
      '@router.get("/long")',
      "def long_handler():",
      ...Array.from({ length: 30 }, (_, index) => `    value_${index} = ${index}`),
    ]);
  });

  it("prepends the prefix of the file's router to every route", async () => {
    const root = repo({
      "app/router.py": `from fastapi import APIRouter

router = APIRouter(prefix="/api")


@router.get("/users")
def list_users():
    return []


@router.post("items")
def create_item():
    return {}
`,
    });

    expect((await extract(root, [])).handlers?.map((handler) => handler.route)).toEqual(["/api/users", "/api/items"]);
  });

  it("adds the router's dependencies and the signature's Depends names to the guards", async () => {
    const root = repo({
      "app/router.py": `from fastapi import APIRouter, Depends

router = APIRouter(dependencies=[Depends(require_admin)])


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    _=Depends(require_admin),
):
    return {}
`,
    });
    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.guards).toEqual(["require_admin"]);
    expect(handler?.calls).toEqual([]);
  });

  it("extracts the Pydantic models of a file with their fields", async () => {
    const root = repo({
      "app/models.py": `from pydantic import BaseModel, Field


class User(BaseModel):
    """A user."""

    email: str
    password: str = Field(...)

    def greeting(self):
        return self.email


class Empty(BaseModel):
    pass
`,
    });

    expect((await extract(root, [])).models).toEqual([
      { file: "app/models.py", line: 4, name: "User", fields: ["email", "password"] },
      { file: "app/models.py", line: 14, name: "Empty", fields: [] },
    ]);
  });
});
