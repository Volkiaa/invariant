import type { getOctokit } from "@actions/github";
import { InvariantError } from "../errors";

export type Octokit = ReturnType<typeof getOctokit>;

/** A failed GitHub API call. The message names the request, never the token. */
export class GitHubError extends InvariantError {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number | undefined,
    detail: string,
  ) {
    super(`${method} ${path} failed${status === undefined ? "" : ` with ${status}`}${detail ? `: ${detail}` : ""}`);
    this.name = "GitHubError";
  }
}

export async function request<T>(method: string, path: string, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    const status = (err as { status?: unknown }).status;
    throw new GitHubError(
      method,
      path,
      typeof status === "number" ? status : undefined,
      err instanceof Error ? err.message : String(err),
    );
  }
}
