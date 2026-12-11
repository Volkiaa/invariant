import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { InvariantError, InvariantFileError } from "../errors";
import {
  type Config,
  type FlowParams,
  type ForbiddenParams,
  FRAMEWORKS,
  type GuardParams,
  HTTP_METHODS,
  type Invariant,
  KINDS,
  LANGUAGES,
  type LlmConfig,
  type OrderParams,
  type Project,
  SEVERITIES,
  SINK_CATALOG_IDS,
} from "../types";

const ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
// A segment like `$X` is an Opengrep metavariable and would match any call.
const SEGMENT = String.raw`(?!\$[A-Z_][A-Z0-9_]*(?:\.|$))[A-Za-z_$][A-Za-z0-9_$]*`;
const NAME_RE = new RegExp(`^${SEGMENT}(\\.${SEGMENT})*$`);
const SOURCE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const guardParamsSchema = z
  .strictObject({
    framework: z.enum(FRAMEWORKS),
    guard: z.string().regex(NAME_RE),
    methods: z
      .array(z.enum(HTTP_METHODS))
      .min(1, "must list at least one method")
      .refine((methods) => new Set(methods).size === methods.length, "must not repeat a method")
      .optional(),
  })
  .refine((guard) => guard.framework !== "django" || guard.methods === undefined, {
    path: ["methods"],
    message: "is not supported for django; a view without a method decorator has no method in Opengrep",
  });

const flowParamsSchema = z.strictObject({
  sources: z.array(z.string().regex(SOURCE_RE)).min(1, "must list at least one source"),
  sinks: z.array(z.enum(SINK_CATALOG_IDS)).min(1, "must list at least one sink"),
});

const orderParamsSchema = z.strictObject({
  first: z.string().regex(NAME_RE),
  // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
  then: z.string().regex(NAME_RE),
});

const forbiddenParamsSchema = z.strictObject({
  call: z.string().regex(NAME_RE),
});

const invariantFields = {
  id: z.string().regex(ID_RE),
  language: z.enum(LANGUAGES),
  description: z.string(),
  scope: z.array(z.string()).min(1),
  severity: z.enum(SEVERITIES).default("block"),
  owner: z.string().optional(),
};

const invariantSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...invariantFields, kind: z.literal("guard"), guard: guardParamsSchema }),
  z.strictObject({ ...invariantFields, kind: z.literal("flow"), flow: flowParamsSchema }),
  z.strictObject({ ...invariantFields, kind: z.literal("order"), order: orderParamsSchema }),
  z.strictObject({ ...invariantFields, kind: z.literal("forbidden"), forbidden: forbiddenParamsSchema }),
]);

const LLM_PROVIDERS = ["anthropic", "openai-compatible"] as const;

const repoLlmSchema = z.strictObject({
  provider: z.enum(LLM_PROVIDERS),
  model: z.string(),
});

const userLlmSchema = z.strictObject({
  provider: z.enum(LLM_PROVIDERS).optional(),
  model: z.string().optional(),
  base_url: z.string().optional(),
  api_key_env: z.string().optional(),
});

const userConfigSchema = z.strictObject({ llm: userLlmSchema.default({}) });

const configSchema = z.strictObject({
  version: z.literal(1),
  exclude: z.array(z.string()),
  llm: repoLlmSchema,
  mining: z.strictObject({ min_support: z.number().min(0).max(1) }).default({ min_support: 0.8 }),
});

const baselineSchema = z.strictObject({
  version: z.literal(1),
  entries: z.array(
    z.strictObject({
      invariant: z.string(),
      file: z.string(),
      line: z.number().int().nonnegative(),
      fingerprint: z.string(),
    }),
  ),
});

const rejectedSchema = z.preprocess(
  (value) => value ?? [],
  z.array(
    z.strictObject({
      id: z.string(),
      kind: z.enum(KINDS),
      key: z.string(),
      rejected_at: z.string(),
    }),
  ),
);

const CONFIG_FILE = ".invariant/config.yml";
const USER_LLM_FIELDS = ["base_url", "api_key_env"] as const;
const DEFAULT_API_KEY_ENV: Record<LlmConfig["provider"], string> = {
  anthropic: "ANTHROPIC_API_KEY",
  "openai-compatible": "OPENAI_API_KEY",
};

/**
 * The user config: `$XDG_CONFIG_HOME/invariant/config.yml`, or `~/.config/invariant/config.yml` when it is unset.
 * A relative XDG_CONFIG_HOME is ignored, as the XDG spec requires: it would let the checkout supply the user config.
 */
export function userConfigPath(env: NodeJS.ProcessEnv): string {
  const configHome = env.XDG_CONFIG_HOME;
  return join(
    configHome && isAbsolute(configHome) ? configHome : join(homedir(), ".config"),
    "invariant",
    "config.yml",
  );
}

/** Loads and validates `.invariant/` under `root`. Throws InvariantFileError on any invalid file. */
export function loadProject(root: string, env: NodeJS.ProcessEnv = process.env): Project {
  const absRoot = resolve(root);
  const dir = join(absRoot, ".invariant");
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new InvariantError(`no .invariant/ directory in ${absRoot}; run invariant init`);
  }
  return {
    root: absRoot,
    config: loadRepoConfig(join(dir, "config.yml"), userConfigPath(env)),
    invariants: loadInvariants(join(dir, "invariants")),
    baseline: loadJsonFile(".invariant/baseline.json", join(dir, "baseline.json"), baselineSchema),
    rejected: loadFile(".invariant/rejected.yml", join(dir, "rejected.yml"), rejectedSchema),
  };
}

/** Validates the text of one invariant file. `file` is the path used in error messages. */
export function parseInvariant(file: string, text: string): Invariant {
  const invariant: Invariant = parseYamlFile(file, text, invariantSchema);
  const expectedId = basename(file, ".yml");
  if (invariant.id !== expectedId) {
    throw new InvariantFileError(file, "id", `id "${invariant.id}" does not match the file name "${expectedId}.yml"`);
  }
  return invariant;
}

/** Serializes an invariant to the YAML of an invariant file, in the field order of the spec. */
export function invariantToYaml(invariant: Invariant): string {
  const doc = {
    id: invariant.id,
    kind: invariant.kind,
    language: invariant.language,
    description: invariant.description,
    scope: invariant.scope,
    severity: invariant.severity,
    ...(invariant.owner === undefined ? {} : { owner: invariant.owner }),
    [invariant.kind]: paramsBlock(invariant),
  };
  return stringifyYaml(doc);
}

function paramsBlock(invariant: Invariant): GuardParams | FlowParams | OrderParams | ForbiddenParams {
  if (invariant.kind === "guard") return invariant.guard;
  if (invariant.kind === "flow") return invariant.flow;
  if (invariant.kind === "order") return invariant.order;
  return invariant.forbidden;
}

function loadInvariants(dir: string): Invariant[] {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isDirectory()) throw new InvariantFileError(".invariant/invariants", "(root)", "must be a directory");
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name.endsWith(".yml"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const label = `.invariant/invariants/${name}`;
      return parseInvariant(label, readRequired(label, join(dir, name)));
    })
    .sort(byId);
}

function byId(a: Invariant, b: Invariant): number {
  if (a.id < b.id) return -1;
  return a.id > b.id ? 1 : 0;
}

/**
 * The LLM config of `project`, with the user config applied. The LLM server and the API key env var come only
 * from the user config, never from the repository. Throws InvariantFileError on an invalid user config.
 */
export function loadLlmConfig(project: Project, env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const file = userConfigPath(env);
  const user = loadUserLlm(file);
  // Bind a custom server to the user's provider, so a repository cannot pick which key goes to it.
  if (user.base_url !== undefined && user.provider === undefined) {
    throw new InvariantError(`llm.provider is required with llm.base_url in ${file}`);
  }
  const provider = user.provider ?? project.config.llm.provider;
  return {
    provider,
    model: user.model ?? project.config.llm.model,
    api_key_env: user.api_key_env ?? DEFAULT_API_KEY_ENV[provider],
    ...(user.base_url === undefined ? {} : { base_url: user.base_url }),
  };
}

function loadRepoConfig(path: string, userConfig: string): Config {
  return parseYamlFile(CONFIG_FILE, readRequired(CONFIG_FILE, path), configSchema, (doc) => {
    const llm = llmFieldsOf(doc);
    for (const field of USER_LLM_FIELDS) {
      if (field in llm) {
        throw new InvariantError(`llm.${field} is not allowed in ${CONFIG_FILE}; set it in ${userConfig}`);
      }
    }
  });
}

function llmFieldsOf(doc: unknown): Record<string, unknown> {
  if (typeof doc !== "object" || doc === null || !("llm" in doc)) return {};
  const llm = (doc as { llm?: unknown }).llm;
  return typeof llm === "object" && llm !== null ? (llm as Record<string, unknown>) : {};
}

function loadUserLlm(file: string): z.infer<typeof userLlmSchema> {
  if (!existsSync(file)) return {};
  return parseYamlFile(file, readFileSync(file, "utf8"), userConfigSchema).llm;
}

function loadFile<S extends z.ZodType>(label: string, path: string, schema: S): z.infer<S> {
  return parseYamlFile(label, readRequired(label, path), schema);
}

function loadJsonFile<S extends z.ZodType>(label: string, path: string, schema: S): z.infer<S> {
  const text = readRequired(label, path);
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new InvariantFileError(label, "(root)", messageOf(err));
  }
  return validate(label, schema, doc);
}

// A pull request controls these paths: a symlink to /dev/zero or outside the repo must never be read.
function readRequired(label: string, path: string): string {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) throw new InvariantError(`${label} is missing; run invariant init`);
  if (!stat.isFile()) throw new InvariantFileError(label, "(root)", "must be a regular file, not a symlink");
  return readFileSync(path, "utf8");
}

function parseYamlFile<S extends z.ZodType>(
  label: string,
  text: string,
  schema: S,
  inspect?: (doc: unknown) => void,
): z.infer<S> {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw new InvariantFileError(label, "(root)", messageOf(err));
  }
  inspect?.(doc);
  return validate(label, schema, doc);
}

function validate<S extends z.ZodType>(label: string, schema: S, doc: unknown): z.infer<S> {
  const result = schema.safeParse(doc);
  if (!result.success) throw invalidFile(label, result.error);
  return result.data;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function invalidFile(label: string, error: z.ZodError): InvariantFileError {
  const issue = error.issues[0];
  if (!issue) return new InvariantFileError(label, "(root)", error.message);
  return new InvariantFileError(label, fieldOf(issue), issue.message);
}

function fieldOf(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return [...issue.path, ...issue.keys].join(".");
  return issue.path.findLast((segment) => typeof segment === "string") ?? "(root)";
}
