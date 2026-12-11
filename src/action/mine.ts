import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "@actions/core";
import { getOctokit } from "@actions/github";
import { stringify as stringifyYaml } from "yaml";
import { baselineText, updateBaseline } from "../baseline";
import { runCheck } from "../checker";
import { InvariantError } from "../errors";
import { mine } from "../miner";
import { invariantToYaml, loadLlmConfig, loadProject, parseInvariant } from "../schema";
import type { Invariant, LlmConfig, MiningReport } from "../types";
import { env, repository } from "./env";
import { type Octokit, request } from "./github";

interface Api {
  octokit: Octokit;
  owner: string;
  repo: string;
}

interface FileChange {
  path: string;
  content: string;
}

interface Base {
  branch: string;
  headSha: string;
  treeSha: string;
}

const MINE_BRANCH_PREFIX = "invariant/mine-";
const SHA_RE = /^[0-9a-f]{40}$/;

/** Writes the runner's user config and returns the directory to use as XDG_CONFIG_HOME. */
export function writeUserConfig(runnerTemp: string, provider: LlmConfig["provider"], baseUrl: string): string {
  const dir = mkdtempSync(join(runnerTemp, "invariant-config-"));
  if (baseUrl !== "") {
    mkdirSync(join(dir, "invariant"));
    writeFileSync(join(dir, "invariant", "config.yml"), stringifyYaml({ llm: { provider, base_url: baseUrl } }));
  }
  return dir;
}

/** Runs the Action in mine mode and returns the exit code. */
export async function runMineMode(): Promise<number> {
  const root = env("GITHUB_WORKSPACE");
  const [owner, repo] = repository();
  const api: Api = {
    octokit: getOctokit(core.getInput("github-token", { required: true }), {
      baseUrl: process.env.GITHUB_API_URL,
    }),
    owner,
    repo,
  };

  const llmKey = core.getInput("llm-api-key", { required: true });
  core.setSecret(llmKey);

  const open = await openMiningPull(api);
  if (open !== undefined) {
    await writeSummary(`Scheduled mining skipped: pull request #${open.number} is open on \`${open.ref}\`.`);
    return 0;
  }

  const project = loadProject(root);
  // The workflow pairs llm-api-key with llm-base-url, so the repository provider only picks the request format.
  process.env.XDG_CONFIG_HOME = writeUserConfig(
    env("RUNNER_TEMP"),
    project.config.llm.provider,
    core.getInput("llm-base-url"),
  );
  process.env[loadLlmConfig(project).api_key_env] = llmKey;
  const report = await mine({ root });
  if (report.candidates.length === 0) {
    await writeSummary("Scheduled mining found no new candidate, so it opened nothing.");
    return 0;
  }

  const files = await minedFiles(root, report);
  const base = await defaultBranchHead(api);
  const branch = `${MINE_BRANCH_PREFIX}${utcDate()}`;
  const title = `Invariant: ${report.candidates.length} new candidates`;
  const commitSha = await commitFiles(api, base, files, title);
  await createBranchRef(api, branch, commitSha);
  const body = pullRequestBody(report, branch);
  const pull = await request("POST", `/repos/${owner}/${repo}/pulls`, () =>
    api.octokit.request("POST /repos/{owner}/{repo}/pulls", {
      owner,
      repo,
      title,
      head: branch,
      base: base.branch,
      body,
    }),
  );
  await writeSummary(
    `Opened pull request #${pull.data.number} with ${report.candidates.length} new candidates on \`${branch}\`.`,
  );
  return 0;
}

/** The mining pull request body: each candidate's evidence and how to reject one. */
export function pullRequestBody(report: MiningReport, branch: string): string {
  const count = report.candidates.length;
  const rows = report.candidates.map(
    (candidate) =>
      `| \`${candidate.id}\` | ${candidate.kind} | ${candidate.holding}/${candidate.targets} | ${outliers(candidate)} |`,
  );
  return [
    `Merging this pull request confirms ${count} new invariant candidate${count === 1 ? "" : "s"} as invariants in \`.invariant/invariants/\` and adds their current violations to \`.invariant/baseline.json\`, so the merge accepts them.`,
    "",
    "| Candidate | Kind | Support | Outliers |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    `To reject a candidate, check out the branch \`${branch}\` and run \`invariant review --reject <id>\`, then push. That records the rejection in \`.invariant/rejected.yml\`, so the candidate does not come back.`,
    "",
  ].join("\n");
}

function outliers(candidate: MiningReport["candidates"][number]): string {
  if (candidate.outliers.length === 0) return "none";
  return candidate.outliers.map((outlier) => `\`${outlier.file}:${outlier.line}\``).join(", ");
}

async function minedFiles(root: string, report: MiningReport): Promise<FileChange[]> {
  const project = loadProject(root);
  const invariants: Invariant[] = report.candidates.map((candidate) => ({
    ...readCandidate(root, candidate.id),
    severity: "block",
  }));
  const ids = invariants.map((invariant) => invariant.id);
  const result = await runCheck({ root, ids, invariants });
  const baseline = updateBaseline(project.baseline, ids, result.violations);
  return [
    ...invariants.map((invariant) => ({
      path: `.invariant/invariants/${invariant.id}.yml`,
      content: invariantToYaml(invariant),
    })),
    { path: ".invariant/baseline.json", content: baselineText(baseline) },
  ];
}

function readCandidate(root: string, id: string): Invariant {
  const file = `.invariant/candidates/${id}.yml`;
  return parseInvariant(file, readFileSync(join(root, file), "utf8"));
}

interface OpenPull {
  number: number;
  ref: string;
}

async function openMiningPull(api: Api): Promise<OpenPull | undefined> {
  const path = `/repos/${api.owner}/${api.repo}/pulls`;
  const pulls = await request("GET", `${path}?state=open`, () =>
    api.octokit.paginate("GET /repos/{owner}/{repo}/pulls", {
      owner: api.owner,
      repo: api.repo,
      state: "open",
      per_page: 100,
    }),
  );
  return findMiningPull(pulls, `${api.owner}/${api.repo}`);
}

interface ListedPull {
  number: number;
  head: { ref: string; repo: { full_name: string } | null };
}

/** The open mining pull request of `repository`. A fork branch with the same prefix does not count. */
export function findMiningPull(pulls: ListedPull[], repository: string): OpenPull | undefined {
  const pull = pulls.find(
    (candidate) => candidate.head.repo?.full_name === repository && candidate.head.ref.startsWith(MINE_BRANCH_PREFIX),
  );
  return pull === undefined ? undefined : { number: pull.number, ref: pull.head.ref };
}

/** Throws when the default branch moved after the checkout: a commit on the new head would revert its baseline. */
export function checkMinedHead(headSha: string, minedSha: string, branch: string): void {
  if (headSha !== minedSha) {
    throw new InvariantError(
      `${branch} moved to ${headSha} after the checkout of ${minedSha}, so the mining commit would undo its changes; run mining again`,
    );
  }
}

async function defaultBranchHead(api: Api): Promise<Base> {
  const repoPath = `/repos/${api.owner}/${api.repo}`;
  const info = await request("GET", repoPath, () =>
    api.octokit.request("GET /repos/{owner}/{repo}", { owner: api.owner, repo: api.repo }),
  );
  const branch = info.data.default_branch;
  if (!branch) throw new InvariantError(`GET ${repoPath} returned no default_branch`);
  const refPath = `${repoPath}/git/ref/heads/${branch}`;
  const ref = await request("GET", refPath, () =>
    api.octokit.request("GET /repos/{owner}/{repo}/git/ref/heads/{branch}", {
      owner: api.owner,
      repo: api.repo,
      branch,
    }),
  );
  const headSha = shaOf(ref.data.object.sha, refPath);
  checkMinedHead(headSha, env("GITHUB_SHA"), branch);
  const commitPath = `${repoPath}/git/commits/${headSha}`;
  const commit = await request("GET", commitPath, () =>
    api.octokit.request("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
      owner: api.owner,
      repo: api.repo,
      commit_sha: headSha,
    }),
  );
  return { branch, headSha, treeSha: shaOf(commit.data.tree.sha, commitPath) };
}

async function commitFiles(api: Api, base: Base, files: FileChange[], message: string): Promise<string> {
  const repoPath = `/repos/${api.owner}/${api.repo}`;
  const blobPath = `${repoPath}/git/blobs`;
  const entries: { path: string; mode: "100644"; type: "blob"; sha: string }[] = [];
  for (const file of files) {
    const blob = await request("POST", blobPath, () =>
      api.octokit.request("POST /repos/{owner}/{repo}/git/blobs", {
        owner: api.owner,
        repo: api.repo,
        content: file.content,
        encoding: "utf-8",
      }),
    );
    entries.push({ path: file.path, mode: "100644", type: "blob", sha: shaOf(blob.data.sha, blobPath) });
  }
  const treePath = `${repoPath}/git/trees`;
  const tree = await request("POST", treePath, () =>
    api.octokit.request("POST /repos/{owner}/{repo}/git/trees", {
      owner: api.owner,
      repo: api.repo,
      base_tree: base.treeSha,
      tree: entries,
    }),
  );
  const commitPath = `${repoPath}/git/commits`;
  const commit = await request("POST", commitPath, () =>
    api.octokit.request("POST /repos/{owner}/{repo}/git/commits", {
      owner: api.owner,
      repo: api.repo,
      message,
      tree: shaOf(tree.data.sha, treePath),
      parents: [base.headSha],
    }),
  );
  return shaOf(commit.data.sha, commitPath);
}

async function createBranchRef(api: Api, branch: string, sha: string): Promise<void> {
  const path = `/repos/${api.owner}/${api.repo}/git/refs`;
  await request("POST", path, () =>
    api.octokit.request("POST /repos/{owner}/{repo}/git/refs", {
      owner: api.owner,
      repo: api.repo,
      ref: `refs/heads/${branch}`,
      sha,
    }),
  );
}

function shaOf(value: string, path: string): string {
  if (!SHA_RE.test(value)) throw new InvariantError(`${path} returned "${value}" instead of a commit SHA`);
  return value;
}

function utcDate(): string {
  return new Date().toISOString().slice(0, 10).replaceAll("-", "");
}

async function writeSummary(text: string): Promise<void> {
  await core.summary.addRaw(`${text}\n`).write();
}
