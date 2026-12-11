import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GuardInvariant, HttpMethod } from "../../types";
import { fixtureInvariant, markerLocation, runCompiled } from "../testing";
import { compileFastifyGuard } from "./fastify";

function guardInvariant(guard: string, methods?: HttpMethod[]): GuardInvariant {
  return {
    id: "admin-guard",
    kind: "guard",
    language: "js",
    description: "Admin endpoints must check the admin role.",
    scope: ["*.js"],
    severity: "block",
    guard: { framework: "fastify", guard, ...(methods === undefined ? {} : { methods }) },
  };
}

async function sample(files: Record<string, string>, guard = "requireAdmin", methods?: HttpMethod[]) {
  const root = mkdtempSync(join(tmpdir(), "invariant-fastify-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return await runCompiled(guardInvariant(guard, methods), root);
}

describe("compileFastifyGuard", () => {
  it("limits the targets to the listed methods", async () => {
    const { targets, violations } = await sample(
      {
        "app.js": `fastify.post("/guarded", { preHandler: requireAdmin }, handler);
fastify.post("/unguarded", handler);
fastify.get("/read", handler);
`,
      },
      "requireAdmin",
      ["POST"],
    );

    expect(targets).toHaveLength(2);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 2 }]);
  });

  it("reports the unguarded handler of the fixture as the only violation", async () => {
    const fixture = fixtureInvariant("fastify-app", "guard");

    const { targets, violations } = await runCompiled(fixture.invariant, fixture.root);

    const marker = markerLocation(join(fixture.root, "src"), "ref:x1");
    const expectedLocation = { file: `src/${marker.file}`, startLine: marker.line };
    expect(targets).toHaveLength(fixture.expect.targets);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([expectedLocation]);
  });

  it("counts a preHandler in the route options as applied", async () => {
    const { violations } = await sample({
      "app.js": `fastify.get("/x", { preHandler: requireAdmin }, handler);
fastify.get("/y", handler);
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 2 }]);
  });

  it("counts an array preHandler and an onRequest option as applied", async () => {
    const { violations } = await sample({
      "app.js": `fastify.get("/x", { preHandler: [requireAdmin] }, handler);
fastify.get("/y", { onRequest: requireAdmin }, handler);
fastify.get("/z", handler);
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 3 }]);
  });

  it("counts a preHandler addHook before the route as applied", async () => {
    const { violations } = await sample({
      "app.js": `export default async function routes(fastify) {
  fastify.addHook("preHandler", requireAdmin);
  fastify.get("/x", handler);
}
`,
      "other.js": `fastify.get("/y", handler);
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: "other.js", startLine: 1 },
    ]);
  });

  it("counts an onRequest addHook before the route as applied", async () => {
    const { violations } = await sample({
      "app.js": `addHook("onRequest", requireAdmin);
fastify.get("/x", handler);
`,
      "other.js": `fastify.get("/y", handler);
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([
      { file: "other.js", startLine: 1 },
    ]);
  });

  it("ignores calls that are not route registrations", async () => {
    const { targets, violations } = await sample({
      "app.js": `fastify.listen(3000);
const x = map.get("k");
fastify.get("/x", handler);
`,
    });

    expect(targets.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 3 }]);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 3 }]);
  });

  it("counts a guard call in the handler body as applied", async () => {
    const { violations } = await sample({
      "app.js": `fastify.get("/x", async (request, reply) => {
  await requireAdmin(request, reply);
  return "x";
});
fastify.get("/y", async () => "y");
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 5 }]);
  });

  it("limits a route object to the listed methods", async () => {
    const { targets, violations } = await sample(
      {
        "app.js": `fastify.route({ method: "POST", url: "/guarded", preHandler: requireAdmin, handler: async () => "x" });
fastify.route({ method: "POST", url: "/unguarded", handler: async () => "y" });
fastify.route({ method: "GET", url: "/read", handler: async () => "z" });
`,
      },
      "requireAdmin",
      ["POST"],
    );

    expect(targets).toHaveLength(2);
    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 2 }]);
  });

  it("keeps a route with computed options as a target when methods are listed", async () => {
    const { targets, violations } = await sample(
      {
        "app.js": `fastify.post("/guarded", { preHandler: requireAdmin }, async () => "x");
fastify.route(makeWriteRoute());
fastify.route({ method: method, url: "/dynamic", handler: async () => "y" });
`,
      },
      "requireAdmin",
      ["POST"],
    );

    expect(targets).toHaveLength(3);
    expect(violations.map(({ startLine }) => startLine)).toEqual([2, 3]);
  });

  it("counts a guarded fastify.route as applied", async () => {
    const { violations } = await sample({
      "app.js": `fastify.route({ method: "GET", url: "/x", preHandler: requireAdmin, handler: async () => "x" });
fastify.route({ method: "GET", url: "/y", handler: async () => "y" });
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 2 }]);
  });

  it("reports the line of the route registration call", async () => {
    const { violations } = await sample({
      "app.js": `const first = 1;
fastify.get(
  "/x",
  async (request) => {
    return request.body;
  },
);
`,
    });

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 2 }]);
  });

  it("matches a dotted guard name", async () => {
    const { violations } = await sample(
      {
        "app.js": `fastify.get("/x", { preHandler: auth.requireAdmin }, handler);
fastify.get("/y", async (request) => auth.requireAdmin(request));
fastify.get("/z", handler);
`,
      },
      "auth.requireAdmin",
    );

    expect(violations.map(({ file, startLine }) => ({ file, startLine }))).toEqual([{ file: "app.js", startLine: 3 }]);
  });

  it("returns only the kind-specific rule parts", () => {
    expect(Object.keys(compileFastifyGuard(guardInvariant("requireAdmin"))).sort()).toEqual([
      "targetRule",
      "violationRule",
    ]);
  });
});
