import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import * as core from "@actions/core";
import { getOctokit } from "@actions/github";
import { runCheck } from "../checker";
import { InvariantError } from "../errors";
import { toSarif } from "../sarif";
import { loadProject } from "../schema";
import type { CheckResult } from "../types";
import {
  botComments,
  commentedFingerprints,
  inlineComments,
  outsideDiff,
  SUMMARY_MARKER,
  summaryBody,
} from "./comments";
import { GitHubError, type Octokit, request } from "./github";
import { addedLines } from "./patch";

interface Api {
  octokit: Octokit;
  owner: string;
  repo: string;
}

interface PullRequestTarget extends Api {
  number: number;
  headSha: string;
}

interface PullRequestPayload {
  number: number;
  pull_request: {
    head: { sha: string; repo: { full_name: string } | null };
    base: { repo: { full_name: string } };
  };
}

interface EventPayload {
  number?: number;
  pull_request?: PullRequestPayload["pull_request"];
}

/** Runs the Action in check mode and returns the exit code. */
export async function runCheckMode(): Promise<number> {
  const eventName = env("GITHUB_EVENT_NAME");
  const root = env("GITHUB_WORKSPACE");
  const [owner, repo] = repository();
  const api: Api = {
    octokit: getOctokit(core.getInput("github-token", { required: true }), {
      baseUrl: process.env.GITHUB_API_URL,
    }),
    owner,
    repo,
  };
  const result = await runCheck({ root });

  const payload = eventName === "pull_request" ? pullRequestPayload() : undefined;
  const fork = payload !== undefined && isFork(payload);
  let summary = summaryBody(result, []);
  if (payload) {
    const pull: PullRequestTarget = { ...api, number: payload.number, headSha: payload.pull_request.head.sha };
    const added = await addedLinesOfPullRequest(pull);
    summary = summaryBody(result, outsideDiff(result.violations, added));
    if (!fork) {
      await postReview(pull, result, added);
      await postSummaryComment(pull, summary);
    }
  }
  await uploadSarif(api, result, root, fork);
  await core.summary.addRaw(summary).write();
  return result.result === "fail" ? 1 : 0;
}

async function addedLinesOfPullRequest(pull: PullRequestTarget): Promise<Map<string, Set<number>>> {
  const { octokit, owner, repo, number } = pull;
  const path = `/repos/${owner}/${repo}/pulls/${number}/files`;
  const files = await request("GET", path, () =>
    octokit.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
      owner,
      repo,
      pull_number: number,
      per_page: 100,
    }),
  );
  const added = new Map<string, Set<number>>();
  for (const file of files) {
    if (file.patch) added.set(file.filename, addedLines(file.patch));
  }
  return added;
}

async function postReview(
  pull: PullRequestTarget,
  result: CheckResult,
  added: Map<string, Set<number>>,
): Promise<void> {
  const { octokit, owner, repo, number, headSha } = pull;
  const listPath = `/repos/${owner}/${repo}/pulls/${number}/comments`;
  const existing = await request("GET", listPath, () =>
    octokit.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/comments", {
      owner,
      repo,
      pull_number: number,
      per_page: 100,
    }),
  );
  const commented = commentedFingerprints(botComments(existing).map((comment) => comment.body));
  const comments = inlineComments(result, added, commented);
  if (comments.length === 0) return;
  const path = `/repos/${owner}/${repo}/pulls/${number}/reviews`;
  await request("POST", path, () =>
    octokit.request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
      owner,
      repo,
      pull_number: number,
      commit_id: headSha,
      event: "COMMENT",
      comments,
    }),
  );
}

async function postSummaryComment(pull: PullRequestTarget, summary: string): Promise<void> {
  const { octokit, owner, repo, number } = pull;
  const listPath = `/repos/${owner}/${repo}/issues/${number}/comments`;
  const existing = await request("GET", listPath, () =>
    octokit.paginate("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", {
      owner,
      repo,
      issue_number: number,
      per_page: 100,
    }),
  );
  const body = `${SUMMARY_MARKER}\n${summary}`;
  const summaryComment = botComments(existing).find((comment) => comment.body?.startsWith(SUMMARY_MARKER));
  if (summaryComment) {
    const path = `/repos/${owner}/${repo}/issues/comments/${summaryComment.id}`;
    await request("PATCH", path, () =>
      octokit.request("PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}", {
        owner,
        repo,
        comment_id: summaryComment.id,
        body,
      }),
    );
    return;
  }
  await request("POST", listPath, () =>
    octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
      owner,
      repo,
      issue_number: number,
      body,
    }),
  );
}

async function uploadSarif(api: Api, result: CheckResult, root: string, fork: boolean): Promise<void> {
  const sarif = gzipSync(Buffer.from(JSON.stringify(toSarif(result, loadProject(root).invariants)))).toString("base64");
  const commitSha = env("GITHUB_SHA");
  const ref = env("GITHUB_REF");
  const path = `/repos/${api.owner}/${api.repo}/code-scanning/sarifs`;
  try {
    await request("POST", path, () =>
      api.octokit.request("POST /repos/{owner}/{repo}/code-scanning/sarifs", {
        owner: api.owner,
        repo: api.repo,
        commit_sha: commitSha,
        ref,
        sarif,
      }),
    );
  } catch (err) {
    if (!fork || !(err instanceof GitHubError) || err.status !== 403) throw err;
    core.warning(err.message);
  }
}

function isFork(payload: PullRequestPayload): boolean {
  return payload.pull_request.head.repo?.full_name !== payload.pull_request.base.repo.full_name;
}

function pullRequestPayload(): PullRequestPayload {
  const text = readFileSync(env("GITHUB_EVENT_PATH"), "utf8");
  let event: EventPayload;
  try {
    event = JSON.parse(text) as EventPayload;
  } catch (err) {
    throw new InvariantError(`GITHUB_EVENT_PATH is not JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof event.number !== "number" || typeof event.pull_request?.head?.sha !== "string") {
    throw new InvariantError("GITHUB_EVENT_PATH does not hold a pull_request event");
  }
  return { number: event.number, pull_request: event.pull_request };
}

function repository(): [string, string] {
  const [owner, repo] = env("GITHUB_REPOSITORY").split("/");
  if (!owner || !repo) throw new InvariantError("GITHUB_REPOSITORY must be owner/repo");
  return [owner, repo];
}

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new InvariantError(`${name} is not set`);
  return value;
}
