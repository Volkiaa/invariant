import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { select } from "@inquirer/prompts";
import { stringify as stringifyYaml } from "yaml";
import { compareText, updateBaseline, writeBaseline } from "../baseline";
import { runCheck } from "../checker";
import { InvariantError } from "../errors";
import { invariantToYaml, loadProject, parseInvariant } from "../schema";
import type { Invariant, RejectedEntry } from "../types";
import { candidateKey } from "./key";

const CANDIDATE_DIR = ".invariant/candidates";
const INVARIANT_DIR = ".invariant/invariants";
const REJECTED_FILE = ".invariant/rejected.yml";
const ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

type ReviewAction = "accept" | "edit" | "reject" | "skip";

interface CandidateFile {
  invariant: Invariant;
  text: string;
}

export async function accept(root: string, id: string): Promise<void> {
  assertId(id);
  await confirmInvariants(root, [withBlockSeverity(readCandidate(root, id).invariant)]);
}

export async function acceptAll(root: string): Promise<void> {
  const ids = candidateIds(root);
  if (ids.length === 0) return;
  const invariants = ids.map((id) => withBlockSeverity(readCandidate(root, id).invariant));
  await confirmInvariants(root, invariants);
}

export function reject(root: string, id: string): void {
  assertId(id);
  const candidate = candidatePath(root, id);
  const invariantFile = invariantPath(root, id);
  const hasCandidate = existsSync(candidate);
  let source: Invariant | undefined;
  if (hasCandidate) {
    source = parseInvariant(candidateLabel(id), readFileSync(candidate, "utf8"));
  } else if (existsSync(invariantFile)) {
    source = parseInvariant(invariantLabel(id), readFileSync(invariantFile, "utf8"));
  }
  if (!source) throw new InvariantError(`no candidate or invariant with id "${id}"`);

  const project = loadProject(root);
  const entry: RejectedEntry = {
    id: source.id,
    kind: source.kind,
    key: candidateKey(source),
    rejected_at: new Date().toISOString(),
  };
  writeFileSync(join(root, REJECTED_FILE), stringifyYaml([...project.rejected, entry]));

  if (hasCandidate) {
    rmSync(candidate);
  } else {
    rmSync(invariantFile);
    writeBaseline(root, updateBaseline(project.baseline, [id], []));
  }
}

export async function interactive(root: string): Promise<void> {
  for (const id of candidateIds(root)) await reviewCandidate(root, id);
}

function withBlockSeverity(invariant: Invariant): Invariant {
  return { ...invariant, severity: "block" as const };
}

async function confirmInvariants(root: string, invariants: Invariant[]): Promise<void> {
  const ids = invariants.map((invariant) => invariant.id);
  const project = loadProject(root);
  const result = await runCheck({ root, ids, invariants });
  const updated = updateBaseline(project.baseline, ids, result.violations);

  mkdirSync(join(root, INVARIANT_DIR), { recursive: true });
  for (const invariant of invariants) {
    writeFileSync(invariantPath(root, invariant.id), invariantToYaml(invariant));
  }
  for (const id of ids) rmSync(candidatePath(root, id));
  writeBaseline(root, updated);
}

async function reviewCandidate(root: string, id: string): Promise<void> {
  let candidate = readCandidate(root, id);
  let invalid: string | undefined;
  while (true) {
    if (invalid === undefined) await showCandidate(root, candidate);
    else process.stderr.write(`invariant: ${invalid}\n`);

    const action = await select<ReviewAction>({
      message: `Review ${id}`,
      choices: [
        { name: "accept", value: "accept" },
        { name: "edit", value: "edit" },
        { name: "reject", value: "reject" },
        { name: "skip", value: "skip" },
      ],
    });
    if (action === "accept") {
      await accept(root, id);
      return;
    }
    if (action === "reject") {
      reject(root, id);
      return;
    }
    if (action === "skip") return;

    openEditor(candidatePath(root, id));
    try {
      candidate = readCandidate(root, id);
      invalid = undefined;
    } catch (error) {
      if (!(error instanceof InvariantError)) throw error;
      invalid = error.message;
    }
  }
}

async function showCandidate(root: string, candidate: CandidateFile): Promise<void> {
  const { invariant, text } = candidate;
  const result = await runCheck({ root, ids: [invariant.id], invariants: [invariant] });
  const support = result.invariants[0];
  const lines = [
    `\n${invariant.id} [${invariant.kind}] ${invariant.description}`,
    text.trimEnd(),
    `Support: ${support?.holding ?? 0}/${support?.targets ?? 0}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  for (const violation of result.violations.filter((entry) => entry.invariant === invariant.id)) {
    process.stdout.write(
      `Outlier: ${violation.file}:${violation.line}\n${snippet(root, violation.file, violation.line)}\n`,
    );
  }
}

function snippet(root: string, file: string, line: number): string {
  const lines = readFileSync(join(root, file), "utf8").split("\n");
  const start = Math.max(0, line - 2);
  return lines
    .slice(start, start + 3)
    .map((text, index) => `${start + index + 1}: ${text}`)
    .join("\n");
}

function openEditor(path: string): void {
  const editor = process.env.EDITOR?.trim();
  if (!editor) throw new InvariantError("$EDITOR is not set; set it or edit the candidate file yourself");
  const [command, ...args] = editor.split(/\s+/);
  if (!command) throw new InvariantError("$EDITOR is empty");
  const result = spawnSync(command, [...args, path], { stdio: "inherit" });
  if (result.status !== 0) throw new InvariantError(`${editor} exited with status ${result.status}`);
}

function readCandidate(root: string, id: string): CandidateFile {
  const path = candidatePath(root, id);
  if (!existsSync(path)) throw new InvariantError(`no candidate with id "${id}"`);
  const text = readFileSync(path, "utf8");
  return { invariant: parseInvariant(candidateLabel(id), text), text };
}

function candidateIds(root: string): string[] {
  const directory = join(root, CANDIDATE_DIR);
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith(".yml"))
    .map((name) => name.slice(0, -".yml".length))
    .sort(compareText);
}

function assertId(id: string): void {
  if (!ID_RE.test(id)) throw new InvariantError(`invalid invariant id "${id}"`);
}

function candidatePath(root: string, id: string): string {
  return join(root, CANDIDATE_DIR, `${id}.yml`);
}

function invariantPath(root: string, id: string): string {
  return join(root, INVARIANT_DIR, `${id}.yml`);
}

function candidateLabel(id: string): string {
  return `${CANDIDATE_DIR}/${id}.yml`;
}

function invariantLabel(id: string): string {
  return `${INVARIANT_DIR}/${id}.yml`;
}
