export const KINDS = ["guard", "flow", "order", "forbidden"] as const;
export type Kind = (typeof KINDS)[number];

export const LANGUAGES = ["js", "python"] as const;
export type Language = (typeof LANGUAGES)[number];

export const SEVERITIES = ["block", "warn"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FRAMEWORKS = ["express", "fastify", "nextjs", "django", "fastapi"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const SINK_CATALOG_IDS = ["log", "http-response", "analytics", "error-report"] as const;
export type SinkCatalogId = (typeof SINK_CATALOG_IDS)[number];

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface GuardParams {
  framework: Framework;
  guard: string;
  methods?: HttpMethod[];
}

export interface FlowParams {
  sources: string[];
  sinks: SinkCatalogId[];
}

export interface OrderParams {
  first: string;
  then: string;
}

export interface ForbiddenParams {
  call: string;
}

interface InvariantBase {
  id: string;
  language: Language;
  description: string;
  scope: string[];
  severity: Severity;
  owner?: string;
}

export type GuardInvariant = InvariantBase & { kind: "guard"; guard: GuardParams };
export type FlowInvariant = InvariantBase & { kind: "flow"; flow: FlowParams };
export type OrderInvariant = InvariantBase & { kind: "order"; order: OrderParams };
export type ForbiddenInvariant = InvariantBase & { kind: "forbidden"; forbidden: ForbiddenParams };
export type Invariant = GuardInvariant | FlowInvariant | OrderInvariant | ForbiddenInvariant;

/** A candidate as the LLM returns it: an invariant without severity and owner, plus a rationale. */
export type Candidate = DistributiveOmit<Invariant, "severity" | "owner"> & { rationale: string };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface RepoLlmConfig {
  provider: "anthropic" | "openai-compatible";
  model: string;
}

export interface LlmConfig extends RepoLlmConfig {
  api_key_env: string;
  base_url?: string;
}

export interface Config {
  version: 1;
  exclude: string[];
  llm: RepoLlmConfig;
  mining: { min_support: number };
}

export interface BaselineEntry {
  invariant: string;
  file: string;
  line: number;
  fingerprint: string;
}

export interface Baseline {
  version: 1;
  entries: BaselineEntry[];
}

export interface RejectedEntry {
  id: string;
  kind: Kind;
  key: string;
  rejected_at: string;
}

export interface Project {
  /** Absolute path of the repo root, the directory that holds `.invariant/`. */
  root: string;
  config: Config;
  invariants: Invariant[];
  baseline: Baseline;
  rejected: RejectedEntry[];
}

/** One Opengrep rule, as it goes into the `rules` list of a config file. */
export type OpengrepRule = Record<string, unknown>;

/**
 * What a kind compiler returns: the kind-specific part of each rule (patterns, mode, ...).
 * `compileInvariant` in src/compilers/index.ts adds id, message, severity, languages and paths.
 */
export interface CompiledRules {
  targetRule: OpengrepRule;
  violationRule: OpengrepRule;
}

/** A finished compiled invariant: two complete Opengrep rules. */
export interface CompiledInvariant {
  target: OpengrepRule;
  violation: OpengrepRule;
}

export interface Match {
  /** The rule id as written in the rule, without any prefix that Opengrep adds. */
  ruleId: string;
  /** Path relative to the scan root, with `/` separators. */
  file: string;
  startLine: number;
  endLine: number;
  matchedText: string;
  /** The abstract content of each metavariable of the rule, keyed by `$NAME`. */
  metavariables: Record<string, string>;
}

export interface Violation {
  invariant: string;
  file: string;
  line: number;
  fingerprint: string;
  severity: Severity;
  baselined: boolean;
}

export type InvariantStatus = "ok" | "violated" | "stale";

export interface InvariantResult {
  id: string;
  kind: Kind;
  severity: Severity;
  status: InvariantStatus;
  targets: number;
  holding: number;
  description: string;
  guard?: GuardParams;
}

export interface ResolvedBaselineEntry {
  invariant: string;
  file: string;
  fingerprint: string;
}

export interface CheckResult {
  scan: "full" | "partial";
  result: "pass" | "fail";
  invariants: InvariantResult[];
  violations: Violation[];
  resolved_baseline: ResolvedBaselineEntry[];
}

export interface StatusEntry extends InvariantResult {
  baseline: { file: string; line: number; fingerprint: string }[];
}

export interface StatusResult {
  invariants: StatusEntry[];
}

export interface HandlerFact {
  framework: Framework;
  file: string;
  line: number;
  method: string;
  /** null for Django. */
  route: string | null;
  guards: string[];
  calls: string[];
  snippet: string;
}

export interface SinkFact {
  catalog: SinkCatalogId;
  file: string;
  line: number;
  callee: string;
  fields: string[];
  snippet: string;
}

export interface ModelFact {
  file: string;
  line: number;
  name: string;
  fields: string[];
}

export interface CallFact {
  callee: string;
  count: number;
  files: string[];
}

export interface FactIndex {
  version: 1;
  frameworks: Framework[];
  handlers: HandlerFact[];
  sinks: SinkFact[];
  models: ModelFact[];
  calls: CallFact[];
}

/** What one extractor contributes; `buildFactIndex` merges and sorts these. */
export type PartialFactIndex = Partial<Pick<FactIndex, "handlers" | "sinks" | "models" | "calls">>;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  system: string;
  messages: ChatMessage[];
  temperature: 0;
}

export interface LlmProvider {
  complete(request: CompletionRequest): Promise<string>;
}

export interface Outlier {
  file: string;
  line: number;
}

export interface MinedCandidate {
  id: string;
  kind: Kind;
  targets: number;
  holding: number;
  outliers: Outlier[];
}

export type DropReason = "invalid" | "stale" | "few-targets" | "low-support";

export interface MiningReport {
  prompt_version: number;
  candidates: MinedCandidate[];
  dropped: { id: string; reason: DropReason; detail: string }[];
  skipped_rejected: number;
  skipped_existing: number;
}
