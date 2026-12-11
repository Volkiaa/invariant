import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { compareText } from "../baseline";
import { runCheck } from "../checker";
import { InvariantError } from "../errors";
import { buildFactIndex } from "../facts";
import { createProvider } from "../llm";
import { redact } from "../redact";
import { candidateKey } from "../review/key";
import { loadLlmConfig, loadProject, parseInvariant } from "../schema";
import type {
  Candidate,
  CompletionRequest,
  Invariant,
  InvariantResult,
  LlmConfig,
  LlmProvider,
  MiningReport,
  Outlier,
  Project,
} from "../types";
import { MIN_TARGETS, PROMPT_VERSION, SYSTEM_PROMPT } from "./prompt";
import { parseCandidateResponse } from "./response";

export interface MineRequest extends CompletionRequest {
  model: string;
  provider: LlmConfig["provider"];
}

export interface MineOptions {
  root: string;
}

/** The redacted mining request, built without sending it. */
export async function mineRequest(root: string): Promise<MineRequest> {
  const llm = loadLlmConfig(loadProject(root));
  const facts = await buildFactIndex(root);
  return {
    system: SYSTEM_PROMPT,
    // Redact each string before serializing: JSON escapes quotes, and the assignment patterns need them.
    messages: [{ role: "user", content: JSON.stringify(facts, redactString, 2) }],
    temperature: 0,
    model: llm.model,
    provider: llm.provider,
  };
}

export async function mine(options: MineOptions): Promise<MiningReport> {
  const project = loadProject(options.root);
  const provider = createProvider(loadLlmConfig(project), process.env);
  const request = await mineRequest(project.root);
  return mineCandidates(project, await askCandidates(provider, request));
}

async function askCandidates(provider: LlmProvider, request: MineRequest): Promise<Candidate[]> {
  const first = await provider.complete(request);
  try {
    return parseCandidateResponse(first);
  } catch (error) {
    const retry = retryRequest(request, first, messageOf(error));
    const second = await provider.complete(retry);
    try {
      return parseCandidateResponse(second);
    } catch (retryError) {
      throw new InvariantError(
        `the candidate response is still invalid after one retry: ${messageOf(retryError)}\n\n${second}`,
      );
    }
  }
}

function retryRequest(request: MineRequest, response: string, detail: string): MineRequest {
  return {
    ...request,
    messages: [
      ...request.messages,
      { role: "assistant", content: redact(response) },
      { role: "user", content: `Your response was invalid:\n${redact(detail)}` },
    ],
  };
}

async function mineCandidates(project: Project, candidates: Candidate[]): Promise<MiningReport> {
  const report: MiningReport = {
    prompt_version: PROMPT_VERSION,
    candidates: [],
    dropped: [],
    skipped_rejected: 0,
    skipped_existing: 0,
  };
  const rejected = new Set(project.rejected.flatMap((entry) => [entry.id, entry.key]));
  const existing = new Set(project.invariants.flatMap((invariant) => [invariant.id, candidateKey(invariant)]));

  for (const candidate of candidates) {
    const body = candidateBody(candidate);
    const parsed = parseCandidate(candidate.id, body);
    if (!parsed.ok) {
      report.dropped.push({ id: candidate.id, reason: "invalid", detail: parsed.detail });
      continue;
    }
    const invariant = parsed.invariant;
    const { entry, outliers } = await measure(project.root, invariant);
    if (entry.targets === 0) {
      report.dropped.push({
        id: invariant.id,
        reason: "stale",
        detail: `no target in ${invariant.scope.join(", ")}`,
      });
      continue;
    }
    if (entry.targets < MIN_TARGETS) {
      report.dropped.push({
        id: invariant.id,
        reason: "few-targets",
        detail: `${entry.targets} target, at least ${MIN_TARGETS} needed`,
      });
      continue;
    }
    if (entry.holding / entry.targets < project.config.mining.min_support) {
      report.dropped.push({
        id: invariant.id,
        reason: "low-support",
        detail: `${entry.holding}/${entry.targets} is below min_support ${project.config.mining.min_support}`,
      });
      continue;
    }
    const key = candidateKey(invariant);
    if (rejected.has(invariant.id) || rejected.has(key)) {
      report.skipped_rejected += 1;
      continue;
    }
    if (existing.has(invariant.id) || existing.has(key)) {
      report.skipped_existing += 1;
      continue;
    }
    writeCandidate(project.root, body);
    report.candidates.push({
      id: invariant.id,
      kind: invariant.kind,
      targets: entry.targets,
      holding: entry.holding,
      outliers,
    });
  }
  report.candidates.sort((a, b) => compareText(a.id, b.id));
  report.dropped.sort((a, b) => compareText(a.id, b.id));
  return report;
}

type ParsedCandidate = { ok: true; invariant: Invariant } | { ok: false; detail: string };

/** Validates one candidate against the M1 invariant schema; a failure is a drop reason, not an error. */
function parseCandidate(id: string, body: CandidateBody): ParsedCandidate {
  try {
    return { ok: true, invariant: parseInvariant(candidateFile(id), JSON.stringify(body)) };
  } catch (error) {
    return { ok: false, detail: messageOf(error) };
  }
}

async function measure(root: string, invariant: Invariant): Promise<{ entry: InvariantResult; outliers: Outlier[] }> {
  const result = await runCheck({ root, invariants: [invariant] });
  const entry = result.invariants.find((measured) => measured.id === invariant.id);
  if (entry === undefined) throw new InvariantError(`the check of ${invariant.id} returned no result`);
  return { entry, outliers: result.violations.map(({ file, line }) => ({ file, line })) };
}

type CandidateBody = Omit<Candidate, "rationale">;

function candidateBody(candidate: Candidate): CandidateBody {
  const { rationale, ...body } = candidate;
  return body;
}

function candidateFile(id: string): string {
  return `.invariant/candidates/${id}.yml`;
}

function redactString(_key: string, value: unknown): unknown {
  return typeof value === "string" ? redact(value) : value;
}

function writeCandidate(root: string, body: CandidateBody): void {
  const dir = join(root, ".invariant", "candidates");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${body.id}.yml`);
  // A checkout can hold a symlink here: writing through it would change a file outside the repository.
  for (const path of [dir, file]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new InvariantError(`${path} is a symlink; remove it before mining`);
    }
  }
  writeFileSync(file, stringifyYaml(body));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
