import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { InvariantError } from "./errors";
import { loadProject } from "./schema";
import { isExcluded } from "./scope";

const execFileAsync = promisify(execFile);

/** The paths below HEAD: staged, unstaged and untracked, with a rename's new path and without deleted files. */
export async function changedFiles(root: string): Promise<string[]> {
  const { exclude } = loadProject(root).config;
  return parseStatus(await gitStatus(root)).filter((path) => !isExcluded(path, exclude));
}

async function gitStatus(root: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
      cwd: root,
    });
    return stdout;
  } catch (error) {
    const failure = error as { stderr?: string; message: string };
    throw new InvariantError(`cannot list the changed files: ${(failure.stderr || failure.message).trim()}`);
  }
}

function parseStatus(stdout: string): string[] {
  const records = stdout.split("\0");
  const files: string[] = [];
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (!record) continue;
    // `git status -z` writes the new path of a rename or copy first, then the old path as its own record.
    if (index + 1 < records.length && /[RC]/.test(record.slice(0, 2))) index++;
    if (record.slice(0, 2).includes("D")) continue;
    files.push(record.slice(3));
  }
  return files;
}
