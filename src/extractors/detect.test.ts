import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Framework } from "../types";
import { detectFrameworks } from "./detect";

const FIXTURES = join(import.meta.dirname, "../../fixtures");

const fixtureCases: [name: string, framework: Framework][] = [
  ["express-app", "express"],
  ["fastify-app", "fastify"],
  ["nextjs-app", "nextjs"],
  ["django-app", "django"],
  ["fastapi-app", "fastapi"],
];

let roots: string[] = [];

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-detect-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("detectFrameworks", () => {
  it.each(fixtureCases)("detects %s as %s", (name, framework) => {
    expect(detectFrameworks(join(FIXTURES, name))).toEqual([framework]);
  });

  it("detects a framework that only a devDependency names", () => {
    const root = repo({ "package.json": JSON.stringify({ devDependencies: { next: "15.1.6" } }) });
    expect(detectFrameworks(root)).toEqual(["nextjs"]);
  });

  it("detects Django in requirements-dev.txt regardless of case and version specifier", () => {
    const root = repo({ "requirements-dev.txt": "Django==5.1.5\n" });
    expect(detectFrameworks(root)).toEqual(["django"]);
  });

  it("detects FastAPI in pyproject.toml", () => {
    const root = repo({ "pyproject.toml": '[tool.poetry.dependencies]\nfastapi = "^0.115"\n' });
    expect(detectFrameworks(root)).toEqual(["fastapi"]);
  });
});
