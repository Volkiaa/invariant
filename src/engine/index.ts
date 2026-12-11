import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { stringify } from "yaml";
import { InvariantError } from "../errors";
import type { Match, OpengrepRule } from "../types";

export interface ScanOptions {
  rules: OpengrepRule[];
  root: string;
  /** Paths relative to root. When given, only these files are scanned. */
  files?: string[];
  /** Globs relative to root that are never scanned. */
  exclude?: string[];
}

const OPENGREP_VERSION = "2.1.0";

interface OpengrepAsset {
  name: string;
  sha256: string;
}

const ASSETS: Readonly<Record<string, OpengrepAsset>> = {
  "linux-x64": {
    name: "opengrep_linux_x86",
    sha256: "d6a68a84c01a3d8ee933f60847decf1b4d0fd7791a26833b32b95922baf28974",
  },
  "linux-arm64": {
    name: "opengrep_linux_aarch64",
    sha256: "3abfc87d66f208efd143a1b408d489af934cea7d9968ab1f37dca001f9886092",
  },
  "darwin-arm64": {
    name: "opengrep_osx_arm64",
    sha256: "0beb60121c3f1702c0aee34c0a7ca02599902f16676f54e4a95f317838f19bdd",
  },
  "darwin-x64": {
    name: "opengrep_osx_x86",
    sha256: "4009b6fa5c45e027835b54837eedf7aa5ea7d778c77a9f98f27cfbc463b2a0da",
  },
};

/** The pinned release asset and its SHA-256 for `platform`/`arch` (Node's `process.platform`/`process.arch`). */
export function opengrepAsset(platform: string, arch: string): OpengrepAsset {
  const asset = ASSETS[`${platform}-${arch}`];
  if (!asset) throw new InvariantError(`Opengrep ${OPENGREP_VERSION} has no binary for ${platform} ${arch}`);
  return asset;
}

/** Where the binary lives for `env`: `$XDG_CACHE_HOME/invariant/opengrep-<version>`, default `~/.cache/invariant/...`. */
export function opengrepCachePath(env: NodeJS.ProcessEnv): string {
  const cacheHome = env.XDG_CACHE_HOME || join(env.HOME ?? homedir(), ".cache");
  return join(cacheHome, "invariant", `opengrep-${OPENGREP_VERSION}`);
}

let ensured: Promise<string> | undefined;

/** Returns the path of the verified, cached Opengrep binary; downloads it on first use. */
export function ensureOpengrep(): Promise<string> {
  ensured ??= install().catch((error: unknown) => {
    ensured = undefined;
    throw error;
  });
  return ensured;
}

export async function scan(options: ScanOptions): Promise<Match[]> {
  if (options.files?.length === 0) return [];
  const binary = await ensureOpengrep();
  const configDir = await mkdtemp(join(tmpdir(), "invariant-rules-"));
  try {
    const configPath = join(configDir, "rules.yml");
    // Opengrep's YAML reader rejects anchors, which the arrays shared by an invariant's two rules would produce.
    await writeFile(configPath, stringify({ rules: options.rules }, { aliasDuplicateObjects: false }));
    const args = [
      "scan",
      // 2.1.0 has no telemetry or version-check flag, and a local --config keeps the scan off the network.
      "--config",
      configPath,
      "--json",
      "--no-rewrite-rule-ids",
      "--force-exclude",
      // The scanned repository must not be able to hide a violation from its own check.
      "--disable-nosem",
      "--x-ignore-semgrepignore-files",
      ...(options.exclude ?? []).flatMap((glob) => ["--exclude", glob]),
      "--",
      ...(options.files ?? ["."]),
    ];
    const report = parseReport(await runOpengrep(binary, args, options.root));
    return await toMatches(report, options.root);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
}

async function install(): Promise<string> {
  const asset = opengrepAsset(process.platform, process.arch);
  const path = opengrepCachePath(process.env);
  const cached = await sha256Of(path);
  if (cached === undefined) {
    await download(asset, path);
    return path;
  }
  if (cached !== asset.sha256) {
    throw new InvariantError(`opengrep checksum mismatch for ${path}: expected ${asset.sha256}, got ${cached}`);
  }
  return path;
}

async function download(asset: OpengrepAsset, path: string): Promise<void> {
  const url = `https://github.com/opengrep/opengrep/releases/download/v${OPENGREP_VERSION}/${asset.name}`;
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new InvariantError(`could not download ${url}: HTTP ${response.status} ${response.statusText}`);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
    const actual = await sha256Of(temporary);
    if (actual !== asset.sha256) {
      throw new InvariantError(`opengrep checksum mismatch for ${url}: expected ${asset.sha256}, got ${actual}`);
    }
    await chmod(temporary, 0o755);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function sha256Of(path: string): Promise<string | undefined> {
  const hash = createHash("sha256");
  try {
    await pipeline(createReadStream(path), hash);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return hash.digest("hex");
}

interface OpengrepReport {
  results: OpengrepResult[];
  errors: { level: string; message: string }[];
}

interface OpengrepResult {
  check_id: string;
  path: string;
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  extra?: { metavars?: Record<string, { abstract_content?: string }> };
}

interface OpengrepRun {
  code: number;
  stdout: string;
  stderr: string;
}

const execFileAsync = promisify(execFile);

async function runOpengrep(binary: string, args: string[], root: string): Promise<OpengrepRun> {
  try {
    const { stdout, stderr } = await execFileAsync(binary, args, {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
      env: envWithoutEngineConfig(),
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number | string; stdout?: string; stderr?: string; message: string };
    if (typeof failure.code !== "number") throw new InvariantError(`could not run Opengrep: ${failure.message}`);
    return { code: failure.code, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
}

// Opengrep reads SEMGREP_* and OPENGREP_* from the environment; a scan depends only on its arguments.
function envWithoutEngineConfig(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SEMGREP|OPENGREP)_/.test(name)));
}

function parseReport(run: OpengrepRun): OpengrepReport {
  let report: OpengrepReport;
  try {
    report = JSON.parse(run.stdout) as OpengrepReport;
  } catch {
    throw new InvariantError(`Opengrep returned unparseable JSON (exit ${run.code}): ${run.stderr || run.stdout}`);
  }
  const failures = report.errors.filter((error) => error.level === "error").map((error) => error.message);
  if (run.code !== 0 || failures.length > 0) {
    throw new InvariantError(`Opengrep failed with exit code ${run.code}: ${failures.join("\n") || run.stderr}`);
  }
  return report;
}

async function toMatches(report: OpengrepReport, root: string): Promise<Match[]> {
  const buffers = new Map<string, Buffer>();
  const matches: Match[] = [];
  for (const result of report.results) {
    let buffer = buffers.get(result.path);
    if (buffer === undefined) {
      buffer = await readFile(join(root, result.path));
      buffers.set(result.path, buffer);
    }
    matches.push({
      ruleId: result.check_id,
      file: result.path.split(sep).join("/"),
      startLine: result.start.line,
      endLine: result.end.line,
      matchedText: buffer.subarray(result.start.offset, result.end.offset).toString("utf8"),
      metavariables: metavariablesOf(result),
    });
  }
  return matches.sort((a, b) => compare(a.file, b.file) || a.startLine - b.startLine || compare(a.ruleId, b.ruleId));
}

function metavariablesOf(result: OpengrepResult): Record<string, string> {
  const metavariables: Record<string, string> = {};
  for (const [name, value] of Object.entries(result.extra?.metavars ?? {})) {
    if (value.abstract_content !== undefined) metavariables[name] = value.abstract_content;
  }
  return metavariables;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
