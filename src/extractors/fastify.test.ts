import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extract } from "./fastify";

const FIXTURES = join(import.meta.dirname, "../../fixtures");

let roots: string[] = [];

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-fastify-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("extract", () => {
  it("extracts the handlers of the fixture with their line, method, route, guards, calls and snippet", async () => {
    const { handlers } = await extract(join(FIXTURES, "fastify-app"), []);
    expect(handlers).toEqual([
      {
        framework: "fastify",
        file: "src/routes/admin.js",
        line: 5,
        method: "GET",
        route: "/admin/users",
        guards: ["requireAdmin"],
        calls: ["db.users.all"],
        snippet: `fastify.get("/admin/users", { preHandler: requireAdmin }, async () => db.users.all())`,
      },
      {
        framework: "fastify",
        file: "src/routes/admin.js",
        line: 7,
        method: "POST",
        route: "/admin/users/:id/ban",
        guards: ["requireAdmin"],
        calls: ["db.users.ban"],
        snippet: `fastify.post("/admin/users/:id/ban", { preHandler: requireAdmin }, async (request) => {
    await db.users.ban(request.params.id);
    return { ok: true };
  })`,
      },
      {
        framework: "fastify",
        file: "src/routes/admin.js",
        line: 12,
        method: "GET",
        route: "/admin/export",
        guards: [],
        calls: ["db.exportAll"],
        snippet: `fastify.get("/admin/export", async () => db.exportAll())`,
      },
      {
        framework: "fastify",
        file: "src/routes/users.js",
        line: 5,
        method: "POST",
        route: "/signup",
        guards: [],
        calls: ["db.users.create", "logger.info", "logger.warn"],
        snippet: `fastify.post("/signup", async (request) => {
    const user = await db.users.create(request.body);
    logger.info({ id: user.id }, "signup");
    logger.warn("new user " + user.email); // ref:x2
    return { id: user.id };
  })`,
      },
      {
        framework: "fastify",
        file: "src/routes/webhooks.js",
        line: 4,
        method: "POST",
        route: "/webhooks/stripe",
        guards: [],
        calls: ["JSON.parse"],
        snippet: `fastify.post("/webhooks/stripe", async (request) => {
    verifySignature(request);
    const event = JSON.parse(request.body);
    return { type: event.type };
  })`,
      },
      {
        framework: "fastify",
        file: "src/routes/webhooks.js",
        line: 10,
        method: "POST",
        route: "/webhooks/github",
        guards: [],
        calls: ["JSON.parse"],
        snippet: `fastify.post("/webhooks/github", async (request) => {
    const event = JSON.parse(request.body); // ref:x3
    verifySignature(request);
    return { type: event.type };
  })`,
      },
    ]);
  });

  it("extracts one handler per method of a route object, with its route and the onRequest guard", async () => {
    const root = repo({
      "src/routes/reports.js": [
        `export default async function reportRoutes(fastify) {`,
        `  fastify.route({`,
        `    method: ["GET", "POST"],`,
        `    url: "/admin/reports",`,
        `    onRequest: [requireAdmin],`,
        `    handler: async (request) => {`,
        `      db.reports.list();`,
        `      db.reports.list();`,
        `      db.cache.get(request.params.id);`,
        `    },`,
        `  });`,
        `}`,
      ].join("\n"),
    });
    const { handlers } = await extract(root, []);
    expect(handlers).toEqual([
      {
        framework: "fastify",
        file: "src/routes/reports.js",
        line: 2,
        method: "GET",
        route: "/admin/reports",
        guards: ["requireAdmin"],
        calls: ["db.reports.list", "db.cache.get"],
        snippet: `fastify.route({
    method: ["GET", "POST"],
    url: "/admin/reports",
    onRequest: [requireAdmin],
    handler: async (request) => {
      db.reports.list();
      db.reports.list();
      db.cache.get(request.params.id);
    },
  })`,
      },
      {
        framework: "fastify",
        file: "src/routes/reports.js",
        line: 2,
        method: "POST",
        route: "/admin/reports",
        guards: ["requireAdmin"],
        calls: ["db.reports.list", "db.cache.get"],
        snippet: `fastify.route({
    method: ["GET", "POST"],
    url: "/admin/reports",
    onRequest: [requireAdmin],
    handler: async (request) => {
      db.reports.list();
      db.reports.list();
      db.cache.get(request.params.id);
    },
  })`,
      },
    ]);
  });

  it("reports no handler when the last argument of another HTTP client's get is an object", async () => {
    const root = repo({
      "src/a.js": [`export async function load(axios) {`, `  await axios.get("/x", { params: { a: 1 } });`, `}`].join(
        "\n",
      ),
    });
    const { handlers } = await extract(root, []);
    expect(handlers).toEqual([]);
  });

  it("takes an identifier as the handler of a registration", async () => {
    const root = repo({ "src/routes/dup.js": `fastify.get("/dup", asyncHandler);` });
    const { handlers } = await extract(root, []);
    expect(handlers).toEqual([
      {
        framework: "fastify",
        file: "src/routes/dup.js",
        line: 1,
        method: "GET",
        route: "/dup",
        guards: [],
        calls: [],
        snippet: `fastify.get("/dup", asyncHandler)`,
      },
    ]);
  });

  it("lists the guard of an addHook in every handler of its file", async () => {
    const root = repo({
      "src/routes/admin.js": [
        `export default async function adminRoutes(fastify) {`,
        `  fastify.addHook("preHandler", requireAdmin);`,
        `  fastify.get("/admin/users", async () => db.users.all());`,
        `  fastify.get("/admin/audit", async () => db.audit.all());`,
        `}`,
      ].join("\n"),
    });
    const { handlers } = await extract(root, []);
    expect(handlers?.map((handler) => ({ line: handler.line, route: handler.route, guards: handler.guards }))).toEqual([
      { line: 3, route: "/admin/users", guards: ["requireAdmin"] },
      { line: 4, route: "/admin/audit", guards: ["requireAdmin"] },
    ]);
  });
});
