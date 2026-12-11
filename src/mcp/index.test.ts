import { appendFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adoptExpressApp, expressInvariants, writeInvariant } from "../checker/testing";
import { markerLocation, REPO_ROOT } from "../compilers/testing";
import { InvariantError } from "../errors";
import { loadProject } from "../schema";
import { createMcpServer, invariantsForFiles, resolveFiles } from "./index";

const NEW_ROUTE = '\nrouter.get("/admin/secrets", async (req, res) => {\n  res.json(await db.exportAll());\n});\n';

let root: string;
let outside: string;

beforeEach(() => {
  root = adoptExpressApp();
  outside = mkdtempSync(join(tmpdir(), "invariant-outside-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe("invariantsForFiles", () => {
  it("lists each invariant whose scope matches, with the paths it applies to", () => {
    const project = loadProject(root);

    const admin = invariantsForFiles(project, ["src/routes/admin.js"]);
    expect(admin.map((invariant) => invariant.id)).toEqual([
      "admin-guard",
      "no-dangerous-call",
      "no-email-in-logs",
      "webhook-verified-first",
    ]);
    expect(admin.map((invariant) => invariant.paths)).toEqual([
      ["src/routes/admin.js"],
      ["src/routes/admin.js"],
      ["src/routes/admin.js"],
      ["src/routes/admin.js"],
    ]);
    expect(admin[0]).toEqual({
      id: "admin-guard",
      kind: "guard",
      severity: "block",
      description: "Admin endpoints must check the admin role.",
      scope: ["src/routes/admin.js"],
      paths: ["src/routes/admin.js"],
      guard: { framework: "express", guard: "requireAdmin" },
    });

    expect(invariantsForFiles(project, ["src/lib/report.js"]).map((invariant) => invariant.id)).toEqual([
      "no-dangerous-call",
    ]);
  });

  it("includes the guard and its methods", () => {
    const admin = expressInvariants().find((entry) => entry.invariant.id === "admin-guard")?.invariant;
    if (admin?.kind !== "guard") throw new Error("fixtures/express-app has no admin-guard invariant");
    writeInvariant(root, { ...admin, guard: { ...admin.guard, methods: ["GET"] } });

    const found = invariantsForFiles(loadProject(root), ["src/routes/admin.js"]);

    expect(found.find((invariant) => invariant.id === "admin-guard")?.guard).toEqual({
      framework: "express",
      guard: "requireAdmin",
      methods: ["GET"],
    });
  });

  it("lists the given paths an invariant applies to, not the others", () => {
    const project = loadProject(root);

    const found = invariantsForFiles(project, ["src/lib/report.js", "src/routes/admin.js", "docs/x.md"]);

    expect(found.map((invariant) => [invariant.id, invariant.paths])).toEqual([
      ["admin-guard", ["src/routes/admin.js"]],
      ["no-dangerous-call", ["src/lib/report.js", "src/routes/admin.js"]],
      ["no-email-in-logs", ["src/routes/admin.js"]],
      ["webhook-verified-first", ["src/routes/admin.js"]],
    ]);
  });
});

describe("resolveFiles", () => {
  it("returns an in-repo path relative to the root", () => {
    expect(resolveFiles(root, ["src/routes/admin.js"])).toEqual(["src/routes/admin.js"]);
  });

  it("accepts a path that does not exist yet", () => {
    expect(resolveFiles(root, ["src/routes/not-yet-written.js"])).toEqual(["src/routes/not-yet-written.js"]);
  });

  it("rejects a path that traverses out of the root", () => {
    expect(() => resolveFiles(root, ["../outside.js"])).toThrow(InvariantError);
    expect(() => resolveFiles(root, ["../outside.js"])).toThrow(/outside the repository: \.\.\/outside\.js/);
  });

  it("rejects a symlink in the repo that points outside the root", () => {
    symlinkSync(join(REPO_ROOT, "package.json"), join(root, "escape.js"));
    symlinkSync("/etc/hostname", join(root, "dangling.js"));

    expect(() => resolveFiles(root, ["escape.js"])).toThrow(/outside the repository: escape\.js/);
    expect(() => resolveFiles(root, ["dangling.js"])).toThrow(/outside the repository: dangling\.js/);
  });

  it("rejects a dangling symlink whose target names another file in the root", () => {
    symlinkSync("missing/../src/routes/admin.js", join(root, "alias.js"));

    expect(() => resolveFiles(root, ["alias.js"])).toThrow(/symlink that does not resolve: alias\.js/);
  });

  it("rejects a directory", () => {
    expect(() => resolveFiles(root, ["src/routes"])).toThrow(/must name a file inside the repository: src\/routes/);
  });

  it("rejects a missing file whose parent directory is a symlink out of the root", () => {
    symlinkSync(outside, join(root, "outdir"));

    expect(() => resolveFiles(root, ["outdir/new.js"])).toThrow(/outside the repository: outdir\/new\.js/);
    expect(() => resolveFiles(root, ["outdir/deep/new.js"])).toThrow(/outside the repository: outdir\/deep\/new\.js/);
  });

  it("rejects a path that names no file", () => {
    expect(() => resolveFiles(root, [""])).toThrow(/path must name a file inside the repository/);
    expect(() => resolveFiles(root, ["."])).toThrow(/path must name a file inside the repository: \.$/);
  });
});

async function withServer(run: (client: Client) => Promise<void>): Promise<void> {
  const server = createMcpServer(root);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await run(client);
  } finally {
    await client.close();
    await server.close();
  }
}

async function callTool(client: Client, name: string, paths: string[]) {
  const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: { paths } }));
  const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
  return { isError: result.isError === true, text };
}

describe("mcp server", () => {
  it("lists the two tools, each with a required paths array of strings", async () => {
    await withServer(async (client) => {
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name).sort()).toEqual(["check_files", "invariants_for_files"]);
      for (const tool of tools) {
        expect(tool.inputSchema).toMatchObject({
          type: "object",
          properties: { paths: { type: "array", items: { type: "string" } } },
          required: ["paths"],
        });
      }
    });
  });

  it("answers invariants_for_files with the invariants that match", async () => {
    await withServer(async (client) => {
      const result = await callTool(client, "invariants_for_files", ["src/lib/report.js"]);

      expect(JSON.parse(result.text).map((invariant: { id: string }) => invariant.id)).toEqual(["no-dangerous-call"]);
    });
  });

  it("answers check_files with a partial scan of the given files", async () => {
    appendFileSync(join(root, "src/routes/admin.js"), NEW_ROUTE);
    const line =
      readFileSync(join(root, "src/routes/admin.js"), "utf8")
        .split("\n")
        .findIndex((text) => text.includes('"/admin/secrets"')) + 1;

    await withServer(async (client) => {
      const result = JSON.parse((await callTool(client, "check_files", ["src/routes/admin.js"])).text);

      expect([result.scan, result.result]).toEqual(["partial", "fail"]);
      expect(
        result.violations
          .filter((violation: { baselined: boolean }) => !violation.baselined)
          .map((violation: { invariant: string; file: string; line: number }) => [
            violation.invariant,
            violation.file,
            violation.line,
          ]),
      ).toEqual([
        ["admin-guard", "src/routes/admin.js", markerLocation(root, "ref:x1").line],
        ["admin-guard", "src/routes/admin.js", line],
      ]);
      expect(result.invariants.every((invariant: { status: string }) => invariant.status !== "stale")).toBe(true);
    });
  });

  it("returns an error result naming a path outside the root", async () => {
    symlinkSync(join(REPO_ROOT, "package.json"), join(root, "escape.js"));

    await withServer(async (client) => {
      for (const tool of ["invariants_for_files", "check_files"]) {
        for (const path of ["../outside.js", "/etc/passwd", "escape.js"]) {
          const result = await callTool(client, tool, [path]);
          expect({ tool, path, isError: result.isError, names: result.text.includes(path) }).toEqual({
            tool,
            path,
            isError: true,
            names: true,
          });
        }
      }
    });
  });
});
