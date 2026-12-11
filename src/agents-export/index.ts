import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { InvariantError } from "../errors";
import { formatGuard } from "../guard";
import { loadProject } from "../schema";
import type { Invariant } from "../types";

export const START_MARKER = "<!-- invariant:start -->";
export const END_MARKER = "<!-- invariant:end -->";

const HEADING = "## Security invariants";
const INSTRUCTION =
  "Run `invariant check --changed` before you commit. It checks the files you changed against these invariants. CI scans the full repository.";

/** The marked section for `invariants`, sorted by id. It holds no timestamp, so it is deterministic. */
export function renderSection(invariants: Invariant[]): string {
  const sorted = [...invariants].sort((a, b) => compareIds(a.id, b.id));
  const lines = [START_MARKER, HEADING, "", INSTRUCTION, ""];
  for (const invariant of sorted) {
    lines.push(
      `### ${invariant.id}`,
      "",
      `- kind: ${invariant.kind}`,
      `- severity: ${invariant.severity}`,
      `- scope: ${invariant.scope.map((scope) => `\`${scope}\``).join(", ")}`,
      `- description: ${invariant.description}`,
      ...(invariant.kind === "guard" ? [`- guard: ${formatGuard(invariant.guard)}`] : []),
      "",
    );
  }
  lines.push(END_MARKER);
  return lines.join("\n");
}

/**
 * Puts `section` into the text of `target`: it replaces the region between the markers, or appends the section
 * after one blank line. Null `text` means the file does not exist; unpaired markers throw InvariantError.
 */
export function applySection(text: string | null, section: string, target: string): string {
  if (text === null) return `${section}\n`;

  const start = text.indexOf(START_MARKER);
  const end = text.indexOf(END_MARKER);
  if (start === -1 && end === -1) return `${text}${gapBeforeSection(text)}${section}\n`;
  if (start === -1 || end === -1 || end < start) {
    throw new InvariantError(
      `${target}: the ${START_MARKER} and ${END_MARKER} markers are not a pair; fix or remove them`,
    );
  }
  return `${text.slice(0, start)}${section}${text.slice(end + END_MARKER.length)}`;
}

/** Writes the invariants of the project under `root` into `target` and returns the absolute path it wrote. */
export function exportAgents(root: string, target: string): string {
  const project = loadProject(root);
  const file = targetPath(project.root, target);
  const existing = existsSync(file) ? readFileSync(file, "utf8") : null;
  writeFileSync(file, applySection(existing, renderSection(project.invariants), target));
  return file;
}

function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function gapBeforeSection(text: string): string {
  if (text === "") return "";
  if (text.endsWith("\n\n")) return "";
  return text.endsWith("\n") ? "\n" : "\n\n";
}

// A cloned repository controls its own symlinks: one must not redirect the write outside the root.
function targetPath(root: string, target: string): string {
  const file = resolve(root, target);
  const outside = (path: string, base: string) => {
    const rel = relative(base, path);
    return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  };
  if (outside(file, root)) throw new InvariantError(`--target ${target} must be a file inside ${root}`);
  const realRoot = realpathSync(root);
  const realParent = realpathSync(dirname(file));
  if (realParent !== realRoot && outside(realParent, realRoot)) {
    throw new InvariantError(`--target ${target} must be a file inside ${root}`);
  }
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new InvariantError(`--target ${target} must be a regular file, not a symlink`);
  return file;
}
