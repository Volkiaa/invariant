import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InvariantError } from "../errors";
import { FRAMEWORKS, type Framework } from "../types";

const NPM_FRAMEWORKS: Record<string, Framework> = { express: "express", fastify: "fastify", next: "nextjs" };

const PYTHON_FRAMEWORKS: Record<string, Framework> = { django: "django", fastapi: "fastapi" };

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Finds the frameworks of the repository from its dependency files, in `FRAMEWORKS` order. */
export function detectFrameworks(root: string): Framework[] {
  const found = new Set<Framework>([...detectNode(root), ...detectPython(root)]);
  return FRAMEWORKS.filter((framework) => found.has(framework));
}

function detectNode(root: string): Framework[] {
  const path = join(root, "package.json");
  if (!existsSync(path)) return [];
  const pkg = readPackageJson(path);
  const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  return names.flatMap((name) => NPM_FRAMEWORKS[name] ?? []);
}

function readPackageJson(path: string): PackageJson {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as PackageJson;
  } catch (err) {
    throw new InvariantError(`package.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function detectPython(root: string): Framework[] {
  const files = readdirSync(root).filter((name) => /^requirements.*\.txt$/.test(name));
  if (existsSync(join(root, "pyproject.toml"))) files.push("pyproject.toml");
  const text = files.map((name) => dependencyText(join(root, name))).join("\n");
  return Object.keys(PYTHON_FRAMEWORKS)
    .filter((name) => mentions(text, name))
    .map((name) => PYTHON_FRAMEWORKS[name])
    .filter((framework): framework is Framework => framework !== undefined);
}

function dependencyText(path: string): string {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n")
    .toLowerCase();
}

function mentions(text: string, packageName: string): boolean {
  return new RegExp(`(^|[^\\w.-])${packageName}(?![\\w.-])`).test(text);
}
