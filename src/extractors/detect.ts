import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InvariantError } from "../errors";
import { isExcluded } from "../scope";
import { FRAMEWORKS, type Framework } from "../types";

const NPM_FRAMEWORKS: Record<string, Framework> = { express: "express", fastify: "fastify", next: "nextjs" };

const PYTHON_FRAMEWORKS: Record<string, Framework> = { django: "django", fastapi: "fastapi" };

const DEPENDENCY_FILE = /^(?:package\.json|pyproject\.toml|requirements.*\.txt)$/;

const MAX_DEPTH = 3;

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface FrameworkDetection {
  /** The frameworks found, in `FRAMEWORKS` order. */
  frameworks: Framework[];
  /** The dependency files read, relative to the root and sorted. */
  dependencyFiles: string[];
}

/** Finds the frameworks from the dependency files of `root` and of its subdirectories up to `MAX_DEPTH` deep. */
export function detectFrameworks(root: string, exclude: string[]): FrameworkDetection {
  const dependencyFiles = dependencyFilesUnder(root, exclude);
  const found = new Set(dependencyFiles.flatMap((file) => frameworksIn(root, file)));
  return { frameworks: FRAMEWORKS.filter((framework) => found.has(framework)), dependencyFiles };
}

function dependencyFilesUnder(root: string, exclude: string[]): string[] {
  const files: string[] = [];

  function visit(directory: string): void {
    if (depthOf(directory) > MAX_DEPTH) return;
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory === "" ? entry.name : `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!isExcluded(`${path}/`, exclude)) visit(path);
      } else if (entry.isFile() && DEPENDENCY_FILE.test(entry.name) && !isExcluded(path, exclude)) {
        files.push(path);
      }
    }
  }

  visit("");
  return files.sort();
}

function depthOf(directory: string): number {
  return directory === "" ? 0 : directory.split("/").length;
}

function frameworksIn(root: string, file: string): Framework[] {
  const path = join(root, file);
  if (file.endsWith("package.json")) {
    const pkg = readPackageJson(path, file);
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    return names.flatMap((name) => NPM_FRAMEWORKS[name] ?? []);
  }
  const text = dependencyText(path);
  return Object.keys(PYTHON_FRAMEWORKS)
    .filter((name) => mentions(text, name))
    .map((name) => PYTHON_FRAMEWORKS[name])
    .filter((framework): framework is Framework => framework !== undefined);
}

function readPackageJson(path: string, file: string): PackageJson {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as PackageJson;
  } catch (err) {
    throw new InvariantError(`${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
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
