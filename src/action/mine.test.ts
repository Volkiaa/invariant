import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { startFakeGitHub } from "../../test/harness/fake-github.mjs";
import { startFakeLlm } from "../../test/harness/fake-llm.mjs";
import type { MiningReport } from "../types";
import { checkMinedHead, findMiningPull, pullRequestBody, runMineMode } from "./mine";

const REPO_CONFIG = `version: 1
exclude: ["node_modules/**"]
llm: { provider: openai-compatible, model: fake-model }
mining: { min_support: 0.5 }
`;

const report: MiningReport = {
  prompt_version: 1,
  candidates: [
    {
      id: "admin-guard",
      kind: "guard",
      targets: 4,
      holding: 3,
      outliers: [{ file: "src/routes/admin.js", line: 22 }],
    },
    { id: "no-email-in-logs", kind: "flow", targets: 2, holding: 2, outliers: [] },
  ],
  dropped: [],
  skipped_rejected: 0,
  skipped_existing: 0,
};

describe("pullRequestBody", () => {
  it("lists each candidate with its kind, support and outliers", () => {
    const body = pullRequestBody(report, "invariant/mine-20260101");
    expect(body).toContain("| `admin-guard` | guard | 3/4 | `src/routes/admin.js:22` |");
    expect(body).toContain("| `no-email-in-logs` | flow | 2/2 | none |");
  });

  it("says how to reject a candidate on the branch", () => {
    const body = pullRequestBody(report, "invariant/mine-20260101");
    expect(body).toContain(
      "check out the branch `invariant/mine-20260101` and run `invariant review --reject <id>`, then push",
    );
  });
});

describe("findMiningPull", () => {
  it("finds the open mining pull request of the repository", () => {
    const pulls = [
      { number: 1, head: { ref: "feature", repo: { full_name: "acme/app" } } },
      { number: 2, head: { ref: "invariant/mine-20261201", repo: { full_name: "acme/app" } } },
    ];
    expect(findMiningPull(pulls, "acme/app")).toEqual({ number: 2, ref: "invariant/mine-20261201" });
  });

  it("ignores a fork branch with the mining prefix", () => {
    const pulls = [
      { number: 3, head: { ref: "invariant/mine-20261201", repo: { full_name: "mallory/app" } } },
      { number: 4, head: { ref: "invariant/mine-20261202", repo: null } },
    ];
    expect(findMiningPull(pulls, "acme/app")).toBeUndefined();
  });
});

describe("checkMinedHead", () => {
  it("fails when the default branch moved after the checkout", () => {
    expect(() => checkMinedHead("b".repeat(40), "a".repeat(40), "main")).toThrow(
      `main moved to ${"b".repeat(40)} after the checkout of ${"a".repeat(40)}`,
    );
  });

  it("accepts the checked-out head", () => {
    expect(() => checkMinedHead("a".repeat(40), "a".repeat(40), "main")).not.toThrow();
  });
});

describe("runMineMode", () => {
  const roots: string[] = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it("writes llm-base-url to the user config and puts the key in the resolved env var", async () => {
    const repo = mkdtempSync(join(tmpdir(), "invariant-action-repo-"));
    const runnerTemp = mkdtempSync(join(tmpdir(), "invariant-action-temp-"));
    roots.push(repo, runnerTemp);
    mkdirSync(join(repo, ".invariant"));
    writeFileSync(join(repo, ".invariant/config.yml"), REPO_CONFIG);
    writeFileSync(join(repo, ".invariant/baseline.json"), '{"version":1,"entries":[]}\n');
    writeFileSync(join(repo, ".invariant/rejected.yml"), "[]\n");
    const summary = join(runnerTemp, "summary.md");
    writeFileSync(summary, "");
    const llm = await startFakeLlm(['{"candidates":[]}']);
    const github = await startFakeGitHub();
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      vi.stubEnv("GITHUB_WORKSPACE", repo);
      vi.stubEnv("GITHUB_REPOSITORY", "acme/app");
      vi.stubEnv("GITHUB_API_URL", github.url);
      vi.stubEnv("GITHUB_STEP_SUMMARY", summary);
      vi.stubEnv("RUNNER_TEMP", runnerTemp);
      vi.stubEnv("XDG_CONFIG_HOME", mkdtempSync(join(tmpdir(), "invariant-action-xdg-")));
      vi.stubEnv("INPUT_GITHUB-TOKEN", "fake-token");
      vi.stubEnv("INPUT_LLM-API-KEY", "fake-key");
      vi.stubEnv("INPUT_LLM-BASE-URL", llm.url);
      vi.stubEnv("OPENAI_API_KEY", "");

      expect(await runMineMode()).toBe(0);

      expect(llm.state.requests).toHaveLength(1);
      expect(process.env.OPENAI_API_KEY).toBe("fake-key");
      const [configHome] = readdirSync(runnerTemp).filter((name) => name.startsWith("invariant-config-"));
      if (configHome === undefined) throw new Error("the Action wrote no user config under RUNNER_TEMP");
      expect(parseYaml(readFileSync(join(runnerTemp, configHome, "invariant/config.yml"), "utf8"))).toEqual({
        llm: { provider: "openai-compatible", base_url: llm.url },
      });
      expect(parseYaml(readFileSync(join(repo, ".invariant/config.yml"), "utf8")).llm).toEqual({
        provider: "openai-compatible",
        model: "fake-model",
      });
    } finally {
      await llm.close();
      await github.close();
    }
  });
});
