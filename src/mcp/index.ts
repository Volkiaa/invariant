import { lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runCheck } from "../checker";
import { InvariantError } from "../errors";
import { loadProject } from "../schema";
import { matchesScope } from "../scope";
import type { GuardParams, Invariant, Project } from "../types";
import { CLI_VERSION } from "../version";

export interface InvariantsForFiles {
  id: string;
  kind: Invariant["kind"];
  severity: Invariant["severity"];
  description: string;
  scope: string[];
  /** The requested paths that this invariant applies to. */
  paths: string[];
  guard?: GuardParams;
}

/** The invariants whose scope matches at least one of `files`, each with the files it applies to. */
export function invariantsForFiles(project: Project, files: string[]): InvariantsForFiles[] {
  return project.invariants.flatMap((invariant) => {
    const matching = files.filter((file) => matchesScope(file, invariant.scope, project.config.exclude));
    if (matching.length === 0) return [];
    const { id, kind, severity, description, scope } = invariant;
    return [
      {
        id,
        kind,
        severity,
        description,
        scope,
        paths: matching,
        ...(invariant.kind === "guard" ? { guard: invariant.guard } : {}),
      },
    ];
  });
}

/** The repo-relative form of each path. Throws InvariantError, naming the path, for a path that is not a file inside root. */
export function resolveFiles(root: string, files: string[]): string[] {
  const realRoot = realpathSync(root);
  return files.map((file) => repoRelative(realRoot, file));
}

// A cloned repository controls its own symlinks: a path must not redirect a read outside the root.
function repoRelative(realRoot: string, file: string): string {
  const absolute = resolve(realRoot, file);
  if (isOutside(relative(realRoot, absolute))) throw outsidePath(file);
  const target = realTarget(absolute);
  const real = relative(realRoot, target.path);
  if (real === "") throw notAFile(file);
  if (isOutside(real)) throw outsidePath(file);
  // A dangling link could name another file through `..`, and Opengrep scans every file below a directory.
  if (target.dangling) throw new InvariantError(`path is a symlink that does not resolve: ${file}`);
  if (statSync(target.path, { throwIfNoEntry: false })?.isFile() === false) throw notAFile(file);
  return real.split(sep).join("/");
}

function isOutside(rel: string): boolean {
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function outsidePath(file: string): InvariantError {
  return new InvariantError(`path is outside the repository: ${file}`);
}

function notAFile(file: string): InvariantError {
  return new InvariantError(`path must name a file inside the repository: ${file}`);
}

interface RealTarget {
  path: string;
  dangling: boolean;
}

// A path that does not exist yet still resolves through the directories above it.
function realTarget(absolute: string): RealTarget {
  try {
    return { path: realpathSync(absolute), dangling: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const parent = dirname(absolute);
  if (parent === absolute) return { path: absolute, dangling: false };
  const realParent = realTarget(parent);
  // A dangling symlink reads nothing, but its target still names where a read would go.
  const link = lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(absolute) : null;
  if (link === null) return { path: join(realParent.path, basename(absolute)), dangling: realParent.dangling };
  return { path: resolve(realParent.path, link), dangling: true };
}

function jsonResult(value: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function createMcpServer(root: string): McpServer {
  const server = new McpServer({
    name: "invariant",
    version: CLI_VERSION,
  });
  const inputSchema = { paths: z.array(z.string()).describe("Paths relative to the repository root") };

  server.registerTool(
    "invariants_for_files",
    {
      description: "The security invariants whose scope matches these files, with their descriptions.",
      inputSchema,
    },
    async ({ paths }) => jsonResult(invariantsForFiles(loadProject(root), resolveFiles(root, paths))),
  );

  server.registerTool(
    "check_files",
    {
      description: "Check these files against the invariants. The scan is partial; CI scans the whole repository.",
      inputSchema,
    },
    async ({ paths }) => jsonResult(await runCheck({ root, files: resolveFiles(root, paths) })),
  );

  return server;
}

/** Serves the tools on stdio until the client closes the connection. Throws if root holds no valid `.invariant/`. */
export async function startMcpServer(root: string): Promise<void> {
  loadProject(root);
  await createMcpServer(root).connect(new StdioServerTransport());
}
