import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extract } from "./nextjs";

const FIXTURE = join(import.meta.dirname, "../../fixtures/nextjs-app");

let roots: string[] = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function tempRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-nextjs-extract-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

describe("extract", () => {
  it("extracts every route handler of the fixture", async () => {
    const { handlers } = await extract(FIXTURE, []);

    expect(
      handlers?.map(({ framework, file, line, method, route, guards, calls }) => ({
        framework,
        file,
        line,
        method,
        route,
        guards,
        calls,
      })),
    ).toEqual([
      {
        framework: "nextjs",
        file: "app/api/admin/export/route.ts",
        line: 3,
        method: "GET",
        route: "/api/admin/export",
        guards: ["Response.json", "db.exportAll"],
        calls: ["Response.json", "db.exportAll"],
      },
      {
        framework: "nextjs",
        file: "app/api/admin/users/route.ts",
        line: 4,
        method: "GET",
        route: "/api/admin/users",
        guards: ["requireAdmin", "Response.json", "db.users.all"],
        calls: ["requireAdmin", "Response.json", "db.users.all"],
      },
      {
        framework: "nextjs",
        file: "app/api/admin/users/route.ts",
        line: 9,
        method: "POST",
        route: "/api/admin/users",
        guards: ["requireAdmin", "Response.json", "db.users.create", "request.json"],
        calls: ["requireAdmin", "Response.json", "db.users.create", "request.json"],
      },
      {
        framework: "nextjs",
        file: "app/api/signup/route.ts",
        line: 3,
        method: "POST",
        route: "/api/signup",
        guards: ["db.users.create", "request.json", "console.log", "console.info", "Response.json"],
        calls: ["db.users.create", "request.json", "console.log", "console.info", "Response.json"],
      },
      {
        framework: "nextjs",
        file: "app/api/webhooks/github/route.ts",
        line: 3,
        method: "POST",
        route: "/api/webhooks/github",
        guards: ["request.text", "JSON.parse", "verifySignature", "Response.json"],
        calls: ["request.text", "JSON.parse", "verifySignature", "Response.json"],
      },
      {
        framework: "nextjs",
        file: "app/api/webhooks/stripe/route.ts",
        line: 3,
        method: "POST",
        route: "/api/webhooks/stripe",
        guards: ["request.text", "verifySignature", "JSON.parse", "Response.json"],
        calls: ["request.text", "verifySignature", "JSON.parse", "Response.json"],
      },
    ]);

    expect(handlers?.find((handler) => handler.file === "app/api/admin/users/route.ts")?.snippet).toBe(
      [
        "export async function GET() {",
        "  await requireAdmin();",
        "  return Response.json(await db.users.all());",
        "}",
      ].join("\n"),
    );
  });

  it("deduplicates calls in source order and cuts a snippet to 20 lines", async () => {
    const steps = Array.from({ length: 22 }, (_, index) => `  await step${index}();`);
    const root = tempRepo({
      "app/api/long/route.ts": [
        "export async function POST() {",
        "  await guard();",
        ...steps,
        "  await guard();",
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.calls).toHaveLength(24);
    expect(handler?.calls.filter((callee) => callee === "guard")).toHaveLength(1);
    expect(handler?.calls[0]).toBe("guard");
    expect(handler?.calls.at(-1)).toBe("Response.json");
    expect(handler?.snippet.split("\n")).toHaveLength(20);
    expect(handler?.snippet.split("\n").at(-1)).toBe("  await step17();");
  });
});

describe("extract arrow handlers", () => {
  it("extracts an exported arrow handler with a block or an expression body", async () => {
    const root = tempRepo({
      "app/api/arrow/route.ts": [
        "export const GET = async (request: Request) => {",
        "  await requireAdmin();",
        "  return Response.json({});",
        "};",
        "",
        "export const POST = async () => Response.json(await db.users.all());",
      ].join("\n"),
    });

    const handlers = (await extract(root, [])).handlers ?? [];

    expect(handlers.map(({ file, line, method, route, calls }) => ({ file, line, method, route, calls }))).toEqual([
      {
        file: "app/api/arrow/route.ts",
        line: 1,
        method: "GET",
        route: "/api/arrow",
        calls: ["requireAdmin", "Response.json"],
      },
      {
        file: "app/api/arrow/route.ts",
        line: 6,
        method: "POST",
        route: "/api/arrow",
        calls: ["Response.json", "db.users.all"],
      },
    ]);
  });
});

describe("extract call sites and routes", () => {
  it("ignores calls in comments and string literals", async () => {
    const root = tempRepo({
      "app/api/comments/route.ts": [
        "export async function GET(req: Request) {",
        "  // requireAdmin();",
        '  const s = "checkAuth(x)";',
        "  return Response.json(s);",
        "}",
      ].join("\n"),
    });

    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.calls).toEqual(["Response.json"]);
    expect(handler?.guards).toEqual(["Response.json"]);
  });

  it("keeps optional chaining in a dotted callee", async () => {
    const root = tempRepo({
      "app/api/optional/route.ts": [
        "export async function GET() {",
        "  const u = db?.users.all();",
        "  return Response.json(u);",
        "}",
      ].join("\n"),
    });

    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.calls).toEqual(["db.users.all", "Response.json"]);
  });

  it("removes route groups from the route path", async () => {
    const root = tempRepo({
      "app/api/(grp)/y/route.ts": ["export async function GET() {", "  return Response.json({});", "}"].join("\n"),
    });

    const [handler] = (await extract(root, [])).handlers ?? [];

    expect(handler?.route).toBe("/api/y");
  });
});
