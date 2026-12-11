import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GuardInvariant, HttpMethod, Match } from "../../types";
import { fixtureInvariant, markerLocation, REPO_ROOT, runCompiled } from "../testing";

function expressGuard(guard: string, methods?: HttpMethod[]): GuardInvariant {
  return {
    id: "admin-guard",
    kind: "guard",
    language: "js",
    description: "Admin endpoints must check the admin role.",
    scope: ["src/**"],
    severity: "block",
    guard: { framework: "express", guard, ...(methods === undefined ? {} : { methods }) },
  };
}

async function scanSample(
  files: Record<string, string>,
  guard = "requireAdmin",
  methods?: HttpMethod[],
): Promise<{ targets: Match[]; violations: Match[] }> {
  const root = mkdtempSync(join(tmpdir(), "invariant-express-guard-"));
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  }
  return runCompiled(expressGuard(guard, methods), root);
}

describe("compileExpressGuard", () => {
  it("limits the targets to the listed methods", async () => {
    const { targets, violations } = await scanSample(
      {
        "src/app.js": `const router = Router();

router.post("/guarded", requireAdmin, (req, res) => {
  res.end();
});
router.post("/unguarded", (req, res) => {
  res.end();
});
router.get("/read", (req, res) => {
  res.end();
});
`,
      },
      "requireAdmin",
      ["POST"],
    );

    expect(targets).toHaveLength(2);
    expect(violations.map((m) => m.startLine)).toEqual([6]);
  });

  it("reports the one unguarded handler of the express fixture", async () => {
    const { invariant, expect: expected } = fixtureInvariant("express-app", "guard");
    const root = mkdtempSync(join(tmpdir(), "invariant-express-app-"));
    cpSync(join(REPO_ROOT, "fixtures", "express-app"), root, {
      recursive: true,
      filter: (src) => !src.endsWith("expected.json"),
    });

    const { targets, violations } = await runCompiled(invariant, root);

    const marker = markerLocation(root, "ref:x1");
    expect(targets).toHaveLength(expected.targets);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: marker.file, startLine: marker.line },
    ]);
  });

  it("counts a guard passed as a middleware argument", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const router = Router();

router.get("/x", requireAdmin, (req, res) => {
  res.end();
});
router.get("/y", (req, res) => {
  res.end();
});
`,
    });

    expect(targets).toHaveLength(2);
    expect(violations.map((m) => m.startLine)).toEqual([6]);
  });

  it("counts a guard applied with use(guard) in the same file only", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const router = Router();
router.use(requireAdmin);

router.get("/x", (req, res) => {
  res.end();
});
`,
      "src/other.js": `const router = Router();

router.get("/y", (req, res) => {
  res.end();
});
`,
    });

    expect(targets).toHaveLength(2);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: "src/other.js", startLine: 3 },
    ]);
  });

  it("counts a guard mounted with use(path, guard) in the same file only", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const router = Router();
router.use("/admin", requireAdmin);

router.get("/admin/users", (req, res) => {
  res.end();
});
`,
      "src/other.js": `const router = Router();

router.get("/users", (req, res) => {
  res.end();
});
`,
    });

    expect(targets).toHaveLength(2);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: "src/other.js", startLine: 3 },
    ]);
  });

  it("counts a handler that calls the guard in its body", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const router = Router();

router.get("/x", (req, res) => {
  requireAdmin(req, res);
  res.end();
});
router.post("/y", (req, res) => {
  res.end();
});
`,
    });

    expect(targets).toHaveLength(2);
    expect(violations.map((m) => m.startLine)).toEqual([7]);
  });

  it("ignores a one-argument get call and counts a guarded one-parameter handler", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const value = cache.get("k");
router.get("/x", async (req) => {
  await requireAdmin(req);
});
router.get("/y", async (req) => value);
`,
    });

    expect(targets.map((m) => m.startLine)).toEqual([2, 5]);
    expect(violations.map((m) => m.startLine)).toEqual([5]);
  });

  it("takes every route method on any receiver as a target", async () => {
    const { targets, violations } = await scanSample({
      "src/app.js": `const router = Router();

app.get("/a", (req, res) => res.end());
app.post("/b", (req, res) => res.end());
app.put("/c", (req, res) => res.end());
app.patch("/d", (req, res) => res.end());
app.delete("/e", (req, res) => res.end());
router.get("/f", requireAdmin, (req, res) => res.end());
router.post("/g", requireAdmin, (req, res) => res.end());
router.put("/h", requireAdmin, (req, res) => res.end());
router.patch("/i", requireAdmin, (req, res) => res.end());
router.delete("/j", requireAdmin, (req, res) => res.end());
`,
    });

    expect(targets).toHaveLength(10);
    expect(violations.map((m) => m.startLine)).toEqual([3, 4, 5, 6, 7]);
  });

  it("reports the line of the registration call, not of the handler", async () => {
    const { violations } = await scanSample({
      "src/app.js": `const router = Router();

router.post(
  "/x",
  async (req, res) => {
    res.end();
  },
);
`,
    });

    expect(violations.map((m) => m.startLine)).toEqual([3]);
  });

  it("handles a dotted guard name", async () => {
    const { violations } = await scanSample(
      {
        "src/app.js": `const router = Router();

router.get("/x", (req, res) => {
  auth.requireAdmin(req, res);
  res.end();
});
router.get("/y", auth.requireAdmin, (req, res) => {
  res.end();
});
router.get("/z", (req, res) => {
  res.end();
});
`,
      },
      "auth.requireAdmin",
    );

    expect(violations.map((m) => m.startLine)).toEqual([10]);
  });
});
