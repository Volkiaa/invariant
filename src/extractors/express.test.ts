import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HandlerFact } from "../types";
import { extract } from "./express";

const ROOT = join(import.meta.dirname, "../../fixtures/express-app");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function sample(source: string): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-express-"));
  roots.push(root);
  writeFileSync(join(root, "app.js"), source);
  return root;
}

function summary(handler: HandlerFact): Pick<HandlerFact, "file" | "line" | "method" | "route" | "guards"> {
  const { file, line, method, route, guards } = handler;
  return { file, line, method, route, guards };
}

describe("extract", () => {
  it("extracts every admin handler with its route, method, line and guard", async () => {
    const { handlers = [] } = await extract(ROOT, []);
    const admin = handlers.filter((handler) => handler.file === "src/routes/admin.js");

    expect(admin.map(summary)).toEqual([
      {
        file: "src/routes/admin.js",
        line: 7,
        method: "GET",
        route: "/admin/users",
        guards: ["requireAdmin"],
      },
      {
        file: "src/routes/admin.js",
        line: 11,
        method: "POST",
        route: "/admin/users/:id/ban",
        guards: ["requireAdmin"],
      },
      {
        file: "src/routes/admin.js",
        line: 16,
        method: "DELETE",
        route: "/admin/users/:id",
        guards: ["requireAdmin"],
      },
      {
        file: "src/routes/admin.js",
        line: 21,
        method: "GET",
        route: "/admin/export",
        guards: [],
      },
    ]);
    expect(admin.every((handler) => handler.framework === "express")).toBe(true);
  });

  it("lists the handler's calls in source order and cuts its snippet", async () => {
    const { handlers = [] } = await extract(ROOT, []);
    const login = handlers.find((handler) => handler.route === "/login");
    const reports = handlers.find((handler) => handler.route === "/reports/monthly");

    expect(login?.calls).toEqual(["db.users.byName", "logger.info", "res.json"]);
    expect(login?.snippet).toBe(`async (req, res) => {
  const user = await db.users.byName(req.body.name);
  logger.info("login", { id: user.id });
  res.json({ id: user.id });
}`);
    expect(reports?.snippet.split("\n")).toHaveLength(20);
    expect(reports?.snippet).not.toContain("INVARIANT_DEEP_LINE");
  });

  it("ignores a method call whose first argument is not a route path", async () => {
    const root = sample(`const v = cache.get("key", fallback);
router.get("/admin/users", async (req, res) => {
  res.json({});
});
`);

    const { handlers = [] } = await extract(root, []);

    expect(handlers.map(summary)).toEqual([
      {
        file: "app.js",
        line: 2,
        method: "GET",
        route: "/admin/users",
        guards: [],
      },
    ]);
  });

  it("applies the file's use middleware to its routes", async () => {
    const root = sample(`const router = require("express").Router();
router.use(requireAdmin);
router.get("/admin/users", async (req, res) => {
  res.json({});
});
`);

    const { handlers = [] } = await extract(root, []);

    expect(handlers.map(summary)).toEqual([
      {
        file: "app.js",
        line: 3,
        method: "GET",
        route: "/admin/users",
        guards: ["requireAdmin"],
      },
    ]);
  });
});
