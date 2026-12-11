import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { InvariantError, InvariantFileError } from "../errors";
import type { Invariant } from "../types";
import { invariantToYaml, loadLlmConfig, loadProject, parseInvariant, userConfigPath } from "./index";

interface Expected {
  invariants: { invariant: Invariant; expect: { targets: number; holding: number; outliers: string[] } }[];
}

const FIXTURE = new URL("../../fixtures/express-app/", import.meta.url);
const expected: Expected = JSON.parse(readFileSync(new URL("expected.json", FIXTURE), "utf8"));
const expectedById = new Map(expected.invariants.map((entry) => [entry.invariant.id, entry.invariant]));

function expectedInvariant(id: string): Invariant {
  const invariant = expectedById.get(id);
  if (!invariant) throw new Error(`fixtures/express-app/expected.json has no invariant ${id}`);
  return invariant;
}

const SORTED_IDS = ["admin-guard", "no-dangerous-call", "no-email-in-logs", "webhook-verified-first"];

const ANTHROPIC_CONFIG = `version: 1
exclude: ["node_modules/**", "dist/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5 }
`;

interface ProjectFiles {
  config?: string;
  invariants?: { name: string; text: string }[];
  baseline?: string;
  rejected?: string;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-schema-"));
  roots.push(root);
  return root;
}

function initProject(root: string, files: ProjectFiles = {}): string {
  const dir = join(root, ".invariant");
  mkdirSync(join(dir, "invariants"), { recursive: true });
  writeFileSync(join(dir, "config.yml"), files.config ?? ANTHROPIC_CONFIG);
  writeFileSync(join(dir, "baseline.json"), files.baseline ?? '{"version":1,"entries":[]}\n');
  writeFileSync(join(dir, "rejected.yml"), files.rejected ?? "");
  for (const file of files.invariants ?? []) writeFileSync(join(dir, "invariants", file.name), file.text);
  return root;
}

function projectRoot(files: ProjectFiles = {}): string {
  return initProject(tempRoot(), files);
}

function userConfigHome(text?: string): string {
  const home = tempRoot();
  if (text !== undefined) {
    mkdirSync(join(home, "invariant"), { recursive: true });
    writeFileSync(join(home, "invariant", "config.yml"), text);
  }
  return home;
}

function fixtureCopy(): string {
  const root = tempRoot();
  cpSync(FIXTURE, root, { recursive: true, filter: (src) => !src.endsWith("expected.json") });
  return root;
}

function errorOf(run: () => unknown): InvariantError {
  try {
    run();
  } catch (err) {
    if (err instanceof InvariantError) return err;
    throw err;
  }
  throw new Error("expected the call to throw");
}

function fileError(run: () => unknown): InvariantFileError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(InvariantFileError);
    if (err instanceof InvariantFileError) return err;
    throw err;
  }
  throw new Error("expected the call to throw");
}

function guardText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...expectedInvariant("admin-guard"), ...overrides });
}

function flowText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...expectedInvariant("no-email-in-logs"), ...overrides });
}

function orderText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...expectedInvariant("webhook-verified-first"), ...overrides });
}

function forbiddenText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...expectedInvariant("no-dangerous-call"), ...overrides });
}

describe("loadProject", () => {
  it("loads the express fixture invariants sorted by id", () => {
    const root = initProject(fixtureCopy(), {
      invariants: expected.invariants.map((entry) => ({
        name: `${entry.invariant.id}.yml`,
        text: JSON.stringify(entry.invariant),
      })),
    });
    const project = loadProject(root);
    expect(project.root).toBe(root);
    expect(project.invariants).toEqual(SORTED_IDS.map(expectedInvariant));
    expect(project.config).toEqual({
      version: 1,
      exclude: ["node_modules/**", "dist/**"],
      llm: { provider: "anthropic", model: "claude-sonnet-5-5" },
      mining: { min_support: 0.8 },
    });
    expect(project.baseline).toEqual({ version: 1, entries: [] });
    expect(project.rejected).toEqual([]);
  });

  it("defaults severity to block", () => {
    const text = JSON.stringify({ ...expectedInvariant("admin-guard"), severity: undefined });
    const project = loadProject(projectRoot({ invariants: [{ name: "admin-guard.yml", text }] }));
    expect(project.invariants[0]?.severity).toBe("block");
  });

  it("rejects an invariant file that is a symlink, without reading its target", () => {
    const root = projectRoot({ invariants: [] });
    symlinkSync("/dev/zero", join(root, ".invariant/invariants/admin-guard.yml"));
    expect(() => loadProject(root)).toThrow(
      expect.objectContaining({
        file: ".invariant/invariants/admin-guard.yml",
        message: expect.stringContaining("symlink"),
      }),
    );
  });

  it("rejects a config.yml that is a symlink", () => {
    const root = projectRoot({ invariants: [] });
    const config = join(root, ".invariant/config.yml");
    const outside = join(tempRoot(), "config.yml");
    writeFileSync(outside, readFileSync(config));
    unlinkSync(config);
    symlinkSync(outside, config);
    expect(() => loadProject(root)).toThrow(InvariantFileError);
  });

  it("reads an invariant file written as JSON text", () => {
    const invariant = expectedInvariant("no-email-in-logs");
    expect(parseInvariant("no-email-in-logs.yml", JSON.stringify(invariant))).toEqual(invariant);
  });

  it("reads a guard restricted to some HTTP methods", () => {
    const invariant = {
      ...expectedInvariant("admin-guard"),
      guard: { framework: "express", guard: "requireAdmin", methods: ["POST", "PUT"] },
    };

    expect(parseInvariant("admin-guard.yml", JSON.stringify(invariant))).toEqual(invariant);
  });

  it("reads a guard name with a `$` that is not an Opengrep metavariable", () => {
    const invariant = {
      ...expectedInvariant("admin-guard"),
      guard: { framework: "express", guard: "auth.$requireAdmin" },
    };

    expect(parseInvariant("admin-guard.yml", JSON.stringify(invariant))).toEqual(invariant);
  });

  it("throws InvariantError when .invariant/ is missing", () => {
    const root = tempRoot();
    expect(() => loadProject(root)).toThrow(
      new InvariantError(`no .invariant/ directory in ${root}; run invariant init`),
    );
  });
});

const INVALID = [
  { title: "an unknown kind", file: "admin-guard.yml", text: guardText({ kind: "magic" }), field: "kind" },
  {
    title: "an id that differs from the file name",
    file: "admin-guard.yml",
    text: guardText({ id: "other-id" }),
    field: "id",
  },
  {
    title: "a guard that is not a dotted identifier",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "express", guard: "requireAdmin(); $X" } }),
    field: "guard",
  },
  {
    title: "a guard that is an Opengrep metavariable",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "express", guard: "$X" } }),
    field: "guard",
  },
  {
    title: "a call with a segment that is an Opengrep metavariable",
    file: "no-dangerous-call.yml",
    text: forbiddenText({ forbidden: { call: "child_process.$EXEC" } }),
    field: "call",
  },
  {
    title: "a first call that is not a dotted identifier",
    file: "webhook-verified-first.yml",
    // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
    text: orderText({ order: { first: "verify(); $X", then: "JSON.parse" } }),
    field: "first",
  },
  {
    title: "a then call that is not a dotted identifier",
    file: "webhook-verified-first.yml",
    // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
    text: orderText({ order: { first: "verifySignature", then: "JSON.parse(); $X" } }),
    field: "then",
  },
  {
    title: "a call that is not a dotted identifier",
    file: "no-dangerous-call.yml",
    text: forbiddenText({ forbidden: { call: "child_process.exec(); $X" } }),
    field: "call",
  },
  {
    title: "a source field that is not an identifier",
    file: "no-email-in-logs.yml",
    text: flowText({ flow: { sources: ["e-mail"], sinks: ["log"] } }),
    field: "sources",
  },
  {
    title: "a sink that is not in the catalog",
    file: "no-email-in-logs.yml",
    text: flowText({ flow: { sources: ["email"], sinks: ["stdout"] } }),
    field: "sinks",
  },
  {
    title: "an empty sinks list",
    file: "no-email-in-logs.yml",
    text: flowText({ flow: { sources: ["email"], sinks: [] } }),
    field: "sinks",
  },
  {
    title: "an empty sources list",
    file: "no-email-in-logs.yml",
    text: flowText({ flow: { sources: [], sinks: ["stdout"] } }),
    field: "sources",
  },
  {
    title: "two params blocks",
    file: "admin-guard.yml",
    text: guardText({ forbidden: { call: "eval" } }),
    field: "forbidden",
  },
  { title: "no params block", file: "admin-guard.yml", text: guardText({ guard: undefined }), field: "guard" },
  { title: "an unknown top-level field", file: "admin-guard.yml", text: guardText({ colour: "red" }), field: "colour" },
  {
    title: "an id that is not a slug",
    file: "not-a-slug.yml",
    text: guardText({ id: "Not_A_Slug" }),
    field: "id",
  },
  {
    title: "an unknown framework",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "koa", guard: "requireAdmin" } }),
    field: "framework",
  },
  {
    title: "a lowercase guard method",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "express", guard: "requireAdmin", methods: ["post"] } }),
    field: "methods",
  },
  {
    title: "a repeated guard method",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "express", guard: "requireAdmin", methods: ["POST", "POST"] } }),
    field: "methods",
  },
  {
    title: "an empty guard methods list",
    file: "admin-guard.yml",
    text: guardText({ guard: { framework: "express", guard: "requireAdmin", methods: [] } }),
    field: "methods",
  },
  {
    title: "guard methods on a django view",
    file: "admin-guard.yml",
    text: guardText({ language: "python", guard: { framework: "django", guard: "require_admin", methods: ["POST"] } }),
    field: "methods",
  },
  { title: "an unknown language", file: "admin-guard.yml", text: guardText({ language: "rust" }), field: "language" },
  { title: "an unknown severity", file: "admin-guard.yml", text: guardText({ severity: "error" }), field: "severity" },
  { title: "an empty scope", file: "admin-guard.yml", text: guardText({ scope: [] }), field: "scope" },
];

describe("invalid invariant files", () => {
  it.each(INVALID)("rejects $title", ({ file, text, field }) => {
    const error = fileError(() => loadProject(projectRoot({ invariants: [{ name: file, text }] })));
    expect(error.file).toBe(`.invariant/invariants/${file}`);
    expect(error.field).toBe(field);
    expect(error.message).toContain(file);
    expect(error.message).toContain(field);
  });
});

describe("config.yml", () => {
  it.each([
    ["base_url", "http://127.0.0.1:8080/v1"],
    ["api_key_env", "GITHUB_TOKEN"],
  ])("rejects llm.%s with the path of the user config", (field, value) => {
    const home = userConfigHome();
    const config = `version: 1
exclude: []
llm: { provider: anthropic, model: gpt-test, ${field}: ${value} }
`;

    const error = errorOf(() => loadProject(projectRoot({ config }), { XDG_CONFIG_HOME: home }));

    expect(error.message).toBe(
      `llm.${field} is not allowed in .invariant/config.yml; set it in ${join(home, "invariant", "config.yml")}`,
    );
    expect(error.exitCode).toBe(2);
  });

  it.each([
    ["anthropic", "ANTHROPIC_API_KEY"],
    ["openai-compatible", "OPENAI_API_KEY"],
  ])("defaults api_key_env for %s", (provider, keyEnv) => {
    const config = `version: 1
exclude: []
llm: { provider: ${provider}, model: gpt-test }
`;
    const env = { XDG_CONFIG_HOME: userConfigHome() };
    expect(loadLlmConfig(loadProject(projectRoot({ config }), env), env)).toEqual({
      provider,
      model: "gpt-test",
      api_key_env: keyEnv,
    });
  });

  it("overrides the repository llm fields with the user config", () => {
    const config = `version: 1
exclude: ["dist/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5 }
mining: { min_support: 0.5 }
`;
    const user = `llm: { provider: openai-compatible, model: gpt-test, base_url: "http://127.0.0.1:8080/v1", api_key_env: OPENAI_API_KEY }
`;

    const env = { XDG_CONFIG_HOME: userConfigHome(user) };
    expect(loadLlmConfig(loadProject(projectRoot({ config }), env), env)).toEqual({
      provider: "openai-compatible",
      model: "gpt-test",
      api_key_env: "OPENAI_API_KEY",
      base_url: "http://127.0.0.1:8080/v1",
    });
  });

  it("requires the user config to choose the provider of its base_url", () => {
    const home = userConfigHome(`llm: { base_url: "http://127.0.0.1:8080/v1" }\n`);
    const env = { XDG_CONFIG_HOME: home };

    const error = errorOf(() => loadLlmConfig(loadProject(projectRoot(), env), env));

    expect(error.message).toBe(
      `llm.provider is required with llm.base_url in ${join(home, "invariant", "config.yml")}`,
    );
  });

  it("rejects an invalid user config when it loads the LLM config, and names the file", () => {
    const home = userConfigHome(`llm: { api_key_env: 1 }\n`);
    const env = { XDG_CONFIG_HOME: home };
    const project = loadProject(projectRoot(), env);

    const error = fileError(() => loadLlmConfig(project, env));

    expect(error.message).toContain(join(home, "invariant", "config.yml"));
  });

  it("ignores a relative XDG_CONFIG_HOME", () => {
    expect(userConfigPath({ XDG_CONFIG_HOME: ".config" })).toBe(join(homedir(), ".config", "invariant", "config.yml"));
  });

  it("rejects a min_support outside [0, 1]", () => {
    const config = `version: 1
exclude: []
llm: { provider: anthropic, model: claude-sonnet-5-5 }
mining: { min_support: 1.5 }
`;
    const error = fileError(() => loadProject(projectRoot({ config }), { XDG_CONFIG_HOME: userConfigHome() }));
    expect(error.file).toBe(".invariant/config.yml");
    expect(error.field).toBe("min_support");
  });
});

describe("baseline.json and rejected.yml", () => {
  const BASELINE = JSON.stringify({
    version: 1,
    entries: [{ invariant: "admin-guard", file: "src/routes/admin.js", line: 22, fingerprint: "sha256:abc" }],
  });

  it("reads the baseline entries and the rejected entries", () => {
    const rejected = `- id: no-dangerous-call
  kind: forbidden
  key: sha256:def
  rejected_at: "2026-01-01T00:00:00.000Z"
`;
    const project = loadProject(projectRoot({ baseline: BASELINE, rejected }));
    expect(project.baseline).toEqual({
      version: 1,
      entries: [{ invariant: "admin-guard", file: "src/routes/admin.js", line: 22, fingerprint: "sha256:abc" }],
    });
    expect(project.rejected).toEqual([
      { id: "no-dangerous-call", kind: "forbidden", key: "sha256:def", rejected_at: "2026-01-01T00:00:00.000Z" },
    ]);
  });

  it.each([
    { title: "an empty file", rejected: "" },
    { title: "an empty list", rejected: "[]\n" },
  ])("treats $title as no rejections", ({ rejected }) => {
    expect(loadProject(projectRoot({ rejected })).rejected).toEqual([]);
  });

  it("rejects a baseline entry without a line", () => {
    const baseline = JSON.stringify({
      version: 1,
      entries: [{ invariant: "admin-guard", file: "src/routes/admin.js", fingerprint: "sha256:abc" }],
    });
    const error = fileError(() => loadProject(projectRoot({ baseline })));
    expect(error.file).toBe(".invariant/baseline.json");
    expect(error.field).toBe("line");
    expect(error.message).toContain("baseline.json");
  });

  it("rejects a baseline.json that is not JSON", () => {
    const error = fileError(() => loadProject(projectRoot({ baseline: "version: 1\nentries: []\n" })));
    expect(error.file).toBe(".invariant/baseline.json");
    expect(error.message).toContain("baseline.json");
  });

  it("rejects a rejected.yml that is not a list", () => {
    const error = fileError(() => loadProject(projectRoot({ rejected: "id: no-dangerous-call\n" })));
    expect(error.file).toBe(".invariant/rejected.yml");
    expect(error.message).toContain("rejected.yml");
  });
});

describe("invariantToYaml", () => {
  it.each(expected.invariants.map((entry) => entry.invariant))("round-trips $id", (invariant) => {
    expect(parseInvariant(`${invariant.id}.yml`, invariantToYaml(invariant))).toEqual(invariant);
  });

  it("writes the fields in spec order with the params block last", () => {
    const yaml = invariantToYaml({ ...expectedInvariant("admin-guard"), owner: "@acme/security" });
    expect(Object.keys(parseYaml(yaml))).toEqual([
      "id",
      "kind",
      "language",
      "description",
      "scope",
      "severity",
      "owner",
      "guard",
    ]);
  });

  it("omits owner when it is unset", () => {
    expect(Object.keys(parseYaml(invariantToYaml(expectedInvariant("admin-guard"))))).toEqual([
      "id",
      "kind",
      "language",
      "description",
      "scope",
      "severity",
      "guard",
    ]);
  });
});
