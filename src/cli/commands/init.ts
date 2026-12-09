import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import { InvariantError } from "../../errors";
import type { Baseline } from "../../types";

const DIR = ".invariant";
const CANDIDATES_IGNORE = ".invariant/candidates/";

const CONFIG_YML = `version: 1
exclude: ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5, api_key_env: ANTHROPIC_API_KEY }
mining: { min_support: 0.8 }
`;

const BASELINE: Baseline = { version: 1, entries: [] };

export function registerInit(program: Command): void {
  program
    .command("init")
    .description("Create .invariant/ in the current repository")
    .action(async () => {
      process.exitCode = await runInit(process.cwd());
    });
}

/** Creates `.invariant/` under `root`. Throws `InvariantError` when it exists, before writing anything. */
export async function runInit(root: string): Promise<number> {
  const dir = join(root, DIR);
  if (existsSync(dir)) throw new InvariantError(`${DIR}/ already exists in ${root}`);

  mkdirSync(join(dir, "invariants"), { recursive: true });
  writeFileSync(join(dir, "config.yml"), CONFIG_YML);
  writeFileSync(join(dir, "baseline.json"), `${JSON.stringify(BASELINE)}\n`);
  writeFileSync(join(dir, "rejected.yml"), "[]\n");
  for (const path of [`${DIR}/config.yml`, `${DIR}/invariants/`, `${DIR}/baseline.json`, `${DIR}/rejected.yml`]) {
    process.stdout.write(`created ${path}\n`);
  }

  if (ignoreCandidates(root)) process.stdout.write(`added ${CANDIDATES_IGNORE} to .gitignore\n`);
  return 0;
}

function ignoreCandidates(root: string): boolean {
  const file = join(root, ".gitignore");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (text.split("\n").includes(CANDIDATES_IGNORE)) return false;
  const separator = text === "" || text.endsWith("\n") ? "" : "\n";
  appendFileSync(file, `${separator}${CANDIDATES_IGNORE}\n`);
  return true;
}
