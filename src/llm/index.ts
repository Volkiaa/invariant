import { notImplemented } from "../errors";
import type { LlmConfig, LlmProvider } from "../types";

/** Builds the provider of `config`. Throws InvariantError when the env var named by api_key_env is empty. */
export function createProvider(_config: LlmConfig, _env: NodeJS.ProcessEnv): LlmProvider {
  throw notImplemented("llm.createProvider");
}
