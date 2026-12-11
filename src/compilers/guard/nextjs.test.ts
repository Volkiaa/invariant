import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GuardInvariant, HttpMethod } from "../../types";
import { fixtureInvariant, markerLocation, runCompiled } from "../testing";

function sampleInvariant(guard: string, methods?: HttpMethod[]): GuardInvariant {
  return {
    id: "sample-guard",
    kind: "guard",
    language: "js",
    description: "Handlers must call the guard.",
    scope: ["**"],
    severity: "block",
    guard: { framework: "nextjs", guard, ...(methods === undefined ? {} : { methods }) },
  };
}

async function scanSample(files: Record<string, string>, guard = "requireAdmin", methods?: HttpMethod[]) {
  const root = mkdtempSync(join(tmpdir(), "invariant-nextjs-guard-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return runCompiled(sampleInvariant(guard, methods), root);
}

describe("compileNextjsGuard", () => {
  it("limits the targets to the listed methods", async () => {
    const result = await scanSample(
      {
        "app/api/admin/route.ts": `export async function POST() {
  await requireAdmin();
  return 1;
}
`,
        "app/api/public/route.ts": `export async function POST() {
  return 2;
}

export async function GET() {
  return 3;
}
`,
      },
      "requireAdmin",
      ["POST"],
    );

    expect(result.targets).toHaveLength(2);
    expect(result.violations).toMatchObject([{ file: "app/api/public/route.ts", startLine: 1 }]);
  });

  it("reports the unguarded admin route of the fixture", async () => {
    const { invariant, expect: expected, root } = fixtureInvariant("nextjs-app", "guard");
    const result = await runCompiled(invariant, root);

    const markerCopy = mkdtempSync(join(tmpdir(), "invariant-nextjs-app-"));
    cpSync(root, markerCopy, { recursive: true, filter: (path) => !path.endsWith("expected.json") });
    const marker = markerLocation(markerCopy, "ref:x1");

    expect(result.targets).toHaveLength(expected.targets);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({ file: marker.file, startLine: marker.line });
  });

  it("matches every route method and reports the handlers without the guard", async () => {
    const result = await scanSample({
      "app/api/admin/route.ts": `export async function GET() {
  await requireAdmin();
  return 1;
}

export async function POST() {
  await requireAdmin();
  return 2;
}

export async function PUT() {
  return 3;
}

export async function PATCH() {
  return 4;
}

export async function DELETE() {
  return 5;
}
`,
    });

    expect(result.targets).toHaveLength(5);
    expect(result.violations.map((match) => match.startLine)).toEqual([11, 15, 19]);
  });

  it("counts a guard call assigned to a variable as applied", async () => {
    const result = await scanSample({
      "app/api/admin/route.ts": `export async function GET(request: Request) {
  const user = await requireAdmin(request);
  return Response.json(user);
}

export async function POST() {
  return Response.json({});
}
`,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.violations.map((match) => match.startLine)).toEqual([6]);
  });

  it("matches an exported const arrow handler", async () => {
    const result = await scanSample({
      "app/api/admin/route.ts": `export const GET = async (request: Request) => {
  await requireAdmin(request);
  return Response.json({});
};

export const POST = async (request: Request) => {
  return Response.json({});
};
`,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.violations.map((match) => match.startLine)).toEqual([6]);
  });

  it("matches a handler in route.js", async () => {
    const result = await scanSample({
      "app/api/admin/route.js": `export async function GET() {
  return 1;
}
`,
      "app/api/admin/route.ts": `export async function POST() {
  await requireAdmin();
  return 2;
}
`,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.violations).toMatchObject([{ file: "app/api/admin/route.js", startLine: 1 }]);
  });

  it("ignores exported handlers in files that are not route files", async () => {
    const result = await scanSample({
      "app/api/admin/route.ts": `export async function GET() {
  return 1;
}

export async function POST() {
  await requireAdmin();
  return 2;
}
`,
      "lib/handlers.ts": `export async function GET() {
  return 3;
}
`,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.violations).toMatchObject([{ file: "app/api/admin/route.ts", startLine: 1 }]);
  });

  it("reports the export line of the handler", async () => {
    const result = await scanSample({
      "app/api/admin/route.ts": `import { db } from "@/lib/db";

export function GET() {
  return db;
}

export async function POST() {
  return db;
}
`,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.violations.map((match) => match.startLine)).toEqual([3, 7]);
  });

  it("counts a dotted guard call as applied", async () => {
    const result = await scanSample(
      {
        "app/api/admin/route.ts": `export async function GET() {
  await auth.requireAdmin();
  return 1;
}

export async function POST() {
  return 2;
}
`,
      },
      "auth.requireAdmin",
    );

    expect(result.targets).toHaveLength(2);
    expect(result.violations.map((match) => match.startLine)).toEqual([6]);
  });

  it("treats a dollar sign in a guard name literally", async () => {
    const result = await scanSample(
      {
        "app/api/admin/route.ts": `export async function GET() {
  await $audit();
  return 1;
}

export async function POST() {
  await other();
  return 2;
}
`,
      },
      "$audit",
    );

    expect(result.targets).toHaveLength(2);
    expect(result.violations.map((match) => match.startLine)).toEqual([6]);
  });
});
