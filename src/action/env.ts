import { InvariantError } from "../errors";

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new InvariantError(`${name} is not set`);
  return value;
}

export function repository(): [string, string] {
  const [owner, repo] = env("GITHUB_REPOSITORY").split("/");
  if (!owner || !repo) throw new InvariantError("GITHUB_REPOSITORY must be owner/repo");
  return [owner, repo];
}
