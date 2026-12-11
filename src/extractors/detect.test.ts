import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Framework } from "../types";
import { detectFrameworks } from "./detect";

const FIXTURES = join(import.meta.dirname, "../../fixtures");
const EXCLUDE = ["node_modules/**", "dist/**"];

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
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe("detectFrameworks", () => {
  it.each(fixtureCases)("detects %s as %s", (name, framework) => {
    expect(detectFrameworks(join(FIXTURES, name), []).frameworks).toEqual([framework]);
  });

  it("detects a framework that only a devDependency names", () => {
    const root = repo({ "package.json": JSON.stringify({ devDependencies: { next: "15.1.6" } }) });
    expect(detectFrameworks(root, []).frameworks).toEqual(["nextjs"]);
  });

  it("detects Django in requirements-dev.txt regardless of case and version specifier", () => {
    const root = repo({ "requirements-dev.txt": "Django==5.1.5\n" });
    expect(detectFrameworks(root, []).frameworks).toEqual(["django"]);
  });

  it("detects FastAPI in pyproject.toml", () => {
    const root = repo({ "pyproject.toml": '[tool.poetry.dependencies]\nfastapi = "^0.115"\n' });
    expect(detectFrameworks(root, []).frameworks).toEqual(["fastapi"]);
  });

  it("detects a monorepo backend from backend/pyproject.toml", () => {
    const root = repo({ "backend/pyproject.toml": '[project]\ndependencies = ["fastapi[standard]>=0.115"]\n' });

    expect(detectFrameworks(root, EXCLUDE)).toEqual({
      frameworks: ["fastapi"],
      dependencyFiles: ["backend/pyproject.toml"],
    });
  });

  it("reads dependency files three directories deep and no deeper", () => {
    const root = repo({
      "apps/web/client/package.json": JSON.stringify({ dependencies: { express: "4.21.2" } }),
      "apps/web/client/nested/package.json": JSON.stringify({ dependencies: { fastify: "5.2.1" } }),
    });

    expect(detectFrameworks(root, EXCLUDE).frameworks).toEqual(["express"]);
  });

  it("skips dependency files under an excluded path", () => {
    const root = repo({
      "node_modules/fastify/package.json": JSON.stringify({ dependencies: { fastify: "5.2.1" } }),
      "backend/package.json": JSON.stringify({ dependencies: { express: "4.21.2" } }),
    });

    expect(detectFrameworks(root, EXCLUDE)).toEqual({
      frameworks: ["express"],
      dependencyFiles: ["backend/package.json"],
    });
  });

  it("names the subdirectory file when its package.json is not valid JSON", () => {
    const root = repo({ "apps/api/package.json": "{" });

    expect(() => detectFrameworks(root, EXCLUDE)).toThrow("apps/api/package.json is not valid JSON");
  });
});
