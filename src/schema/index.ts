import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { InvariantError, InvariantFileError } from "../errors";
import {
  type FlowParams,
  type ForbiddenParams,
  FRAMEWORKS,
  type GuardParams,
  type Invariant,
  KINDS,
  LANGUAGES,
  type OrderParams,
  type Project,
  SEVERITIES,
  SINK_CATALOG_IDS,
} from "../types";

const ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
const SOURCE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const guardParamsSchema = z.strictObject({
  framework: z.enum(FRAMEWORKS),
  guard: z.string().regex(NAME_RE),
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

const llmSchema = z
  .strictObject({
    provider: z.enum(["anthropic", "openai-compatible"]),
    model: z.string(),
    api_key_env: z.string(),
    base_url: z.string().optional(),
  })
  .refine((llm) => llm.provider !== "openai-compatible" || llm.base_url !== undefined, {
    path: ["base_url"],
    message: "required when provider is openai-compatible",
  });

const configSchema = z.strictObject({
  version: z.literal(1),
  exclude: z.array(z.string()),
  llm: llmSchema,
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

/** Loads and validates `.invariant/` under `root`. Throws InvariantFileError on any invalid file. */
export function loadProject(root: string): Project {
  const absRoot = resolve(root);
  const dir = join(absRoot, ".invariant");
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new InvariantError(`no .invariant/ directory in ${absRoot}; run invariant init`);
  }
  return {
    root: absRoot,
    config: loadFile(".invariant/config.yml", join(dir, "config.yml"), configSchema),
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

function parseYamlFile<S extends z.ZodType>(label: string, text: string, schema: S): z.infer<S> {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw new InvariantFileError(label, "(root)", messageOf(err));
  }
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
