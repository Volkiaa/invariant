import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GuardInvariant, HttpMethod } from "../../types";
import { fixtureInvariant, markerLocation, runCompiled } from "../testing";

function adminGuard(guard: string, methods?: HttpMethod[]): GuardInvariant {
  return {
    id: "admin-guard",
    kind: "guard",
    language: "python",
    description: "Admin endpoints must check the admin role.",
    scope: ["**/*.py"],
    severity: "block",
    guard: { framework: "fastapi", guard, ...(methods === undefined ? {} : { methods }) },
  };
}

async function scanSample(
  files: Record<string, string>,
  guard = "require_admin",
  methods?: HttpMethod[],
): Promise<{ targets: string[]; violations: string[] }> {
  const root = mkdtempSync(join(tmpdir(), "invariant-fastapi-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const { targets, violations } = await runCompiled(adminGuard(guard, methods), root);
  const at = (match: { file: string; startLine: number }) => `${match.file}:${match.startLine}`;
  return { targets: targets.map(at), violations: violations.map(at) };
}

describe("compileFastapiGuard", () => {
  it("limits the targets to the listed methods", async () => {
    const { targets, violations } = await scanSample(
      {
        "sample.py": `from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()


@router.post("/guarded")
def guarded(_=Depends(require_admin)):
    return 1


@router.post("/unguarded")
def unguarded():
    return 2


@router.get("/read")
def read():
    return 3
`,
      },
      "require_admin",
      ["POST"],
    );

    expect(targets).toEqual(["sample.py:7", "sample.py:12"]);
    expect(violations).toEqual(["sample.py:12"]);
  });

  it("counts the fixture's handlers and reports only the unguarded one", async () => {
    const { invariant, expect: expected, root } = fixtureInvariant("fastapi-app", "guard");
    const copy = mkdtempSync(join(tmpdir(), "invariant-fastapi-app-"));
    cpSync(root, copy, { recursive: true, filter: (path) => !path.endsWith("expected.json") });

    const { targets, violations } = await runCompiled(invariant, copy);
    const marker = markerLocation(copy, "ref:x1");

    expect(targets.length).toBe(expected.targets);
    expect(violations.map((match) => ({ file: match.file, startLine: match.startLine }))).toEqual([
      { file: marker.file, startLine: marker.line },
    ]);
  });

  it("counts every route method on any receiver, for def and async def", async () => {
    const { targets, violations } = await scanSample({
      "sample.py": `from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()


@router.get("/a")
def a(_=Depends(require_admin)):
    return 1


@app.post("/b")
async def b(user=Depends(require_admin)):
    return 2


@router.put("/c")
def c(_=Depends(require_admin)):
    return 3


@app.patch("/d")
async def d(_=Depends(require_admin)):
    return 4


@router.delete("/e")
def e(_=Depends(require_admin)):
    return 5
`,
    });

    expect(targets).toEqual(["sample.py:7", "sample.py:12", "sample.py:17", "sample.py:22", "sample.py:27"]);
    expect(violations).toEqual([]);
  });

  it("counts a parameter annotated with Annotated[..., Depends(guard)] as applied", async () => {
    const { violations } = await scanSample({
      "sample.py": `from typing import Annotated
from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()


@router.get("/admin/users")
def list_users(_: Annotated[str, Depends(require_admin)]):
    return []


@router.get("/public")
def public():
    return []
`,
    });

    expect(violations).toEqual(["sample.py:13"]);
  });

  it("counts a parameter annotated with the file's Annotated alias as applied", async () => {
    const { violations } = await scanSample({
      "sample.py": `from typing import Annotated
from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()

CurrentUser = Annotated[str, Depends(require_admin)]


@router.get("/admin/users")
def list_users(user: CurrentUser):
    return []


@router.get("/public")
def public():
    return []
`,
    });

    expect(violations).toEqual(["sample.py:15"]);
  });

  it("counts a parameter annotated with an alias from another file as applied", async () => {
    const { violations } = await scanSample(
      {
        "app/api/deps.py": `from typing import Annotated
from fastapi import Depends


def get_current_user():
    ...


CurrentUser = Annotated[object, Depends(get_current_user)]
`,
        "app/api/routes/items.py": `from fastapi import APIRouter

from app.api.deps import CurrentUser

router = APIRouter()


@router.get("/items")
def read_items(current_user: CurrentUser):
    return []


@router.get("/public")
def public():
    return []
`,
      },
      "get_current_user",
    );

    expect(violations).toEqual(["app/api/routes/items.py:13"]);
  });

  it("counts a parameter annotated with an imported module's alias as applied", async () => {
    const { violations } = await scanSample(
      {
        "app/api/deps.py": `from typing import Annotated
from fastapi import Depends

CurrentUser = Annotated[object, Depends(get_current_user)]
`,
        "app/api/routes/items.py": `import app.api.deps as deps
from fastapi import APIRouter

router = APIRouter()


@router.get("/items")
def read_items(user: deps.CurrentUser):
    return []


@router.get("/public")
def public():
    return []
`,
      },
      "get_current_user",
    );

    expect(violations).toEqual(["app/api/routes/items.py:12"]);
  });

  it("counts a parameter annotated with an alias name whose definitions conflict for neither guard", async () => {
    const files = {
      "app/admin.py": `from typing import Annotated
from fastapi import Depends

CurrentUser = Annotated[object, Depends(require_admin)]
`,
      "app/public.py": `from typing import Annotated
from fastapi import Depends

CurrentUser = Annotated[object, Depends(load_user)]
`,
      "app/routes/items.py": `from fastapi import APIRouter

from app.api.deps import CurrentUser

router = APIRouter()


@router.get("/items")
def read_items(current_user: CurrentUser):
    return []


@router.get("/public")
def public():
    return []
`,
    };

    const admin = await scanSample(files, "require_admin");
    const user = await scanSample(files, "load_user");

    expect(admin.violations).toEqual(["app/routes/items.py:8", "app/routes/items.py:13"]);
    expect(user.violations).toEqual(["app/routes/items.py:8", "app/routes/items.py:13"]);
  });

  it("counts a default of Depends(guard) as applied", async () => {
    const { violations } = await scanSample({
      "sample.py": `from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()


@router.get("/admin/users")
def list_users(_=Depends(require_admin)):
    return []


@router.get("/public")
def public():
    return []
`,
    });

    expect(violations).toEqual(["sample.py:12"]);
  });

  it("counts a dependencies list on the decorator as applied", async () => {
    const { violations } = await scanSample({
      "sample.py": `from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter()


@router.delete("/admin/users/{user_id}", dependencies=[Depends(require_admin)])
def delete_user(user_id: int):
    return {}


@router.post("/admin/purge", dependencies=[Depends(require_superuser), Depends(require_admin)])
def purge():
    return {}


@router.get("/public")
def public():
    return {}
`,
    });

    expect(violations).toEqual(["sample.py:17"]);
  });

  it("counts a dependencies list on the file's APIRouter as applied", async () => {
    const { violations } = await scanSample({
      "app/guarded.py": `from fastapi import APIRouter, Depends
from app.auth import require_admin

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


@router.get("/users")
def list_users():
    return []
`,
      "app/public.py": `from fastapi import APIRouter

router = APIRouter()


@router.get("/public")
def public():
    return []
`,
    });

    expect(violations).toEqual(["app/public.py:6"]);
  });

  it("does not count a call in the handler body as applied", async () => {
    const { violations } = await scanSample({
      "sample.py": `from fastapi import APIRouter
from app.auth import require_admin

router = APIRouter()


@router.post("/admin/run")
def run():
    require_admin()
    return {}


@router.post("/public")
def public():
    return {}
`,
    });

    expect(violations).toEqual(["sample.py:7", "sample.py:13"]);
  });

  it("reports the first decorator of the handler", async () => {
    const { violations } = await scanSample({
      "sample.py": `from fastapi import APIRouter

router = APIRouter()


@admin_only
@router.get("/admin/export")
def export_all():
    return []
`,
    });

    expect(violations).toEqual(["sample.py:6"]);
  });

  it("accepts a dotted guard name", async () => {
    const { violations } = await scanSample(
      {
        "sample.py": `from fastapi import APIRouter, Depends
import auth

router = APIRouter()


@router.get("/admin/users")
def list_users(_=Depends(auth.require_admin)):
    return []


@router.get("/public")
def public():
    return []
`,
      },
      "auth.require_admin",
    );

    expect(violations).toEqual(["sample.py:12"]);
  });
});
