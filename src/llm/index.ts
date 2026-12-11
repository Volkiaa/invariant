import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { InvariantError } from "../errors";
import { userConfigPath } from "../schema";
import type { CompletionRequest, LlmConfig, LlmProvider } from "../types";
import { CLI_VERSION } from "../version";

const ANTHROPIC_MAX_TOKENS = 16000;

/** Builds the provider of `config`. Throws InvariantError when the env var named by api_key_env is empty. */
export function createProvider(config: LlmConfig, env: NodeJS.ProcessEnv): LlmProvider {
  if (config.base_url === undefined) {
    if (config.provider === "openai-compatible") {
      throw new InvariantError(
        `llm.base_url is required when provider is openai-compatible; set it in ${userConfigPath(env)}`,
      );
    }
  } else {
    checkBaseUrl(config.base_url);
  }
  const apiKey = env[config.api_key_env] ?? "";
  if (apiKey === "") {
    throw new InvariantError(
      `the environment variable ${config.api_key_env} is empty; set it to your ${config.provider} API key`,
    );
  }
  switch (config.provider) {
    case "anthropic":
      return anthropicProvider(config, apiKey);
    case "openai-compatible":
      return openAiCompatibleProvider(config, apiKey);
  }
}

function checkBaseUrl(baseUrl: string): void {
  const url = URL.parse(baseUrl);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new InvariantError(`llm.base_url "${baseUrl}" is not an http or https URL`);
  }
}

function anthropicProvider(config: LlmConfig, apiKey: string): LlmProvider {
  const client = new Anthropic({ apiKey, baseURL: config.base_url });
  return {
    complete: (request) =>
      completeWith("anthropic", apiKey, async () => {
        const message = await client.messages.create(anthropicParams(config, request));
        return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      }),
  };
}

function anthropicParams(config: LlmConfig, request: CompletionRequest) {
  // The Anthropic API version of the pinned SDK rejects every sampling parameter, temperature included.
  return {
    model: config.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    system: request.system,
    messages: request.messages,
  };
}

function openAiCompatibleProvider(config: LlmConfig, apiKey: string): LlmProvider {
  const client = new OpenAI({
    apiKey,
    baseURL: config.base_url,
    // OpenCode Go rejects a request without its own session id; other servers ignore the unknown header.
    defaultHeaders: { "user-agent": `invariant-cli/${CLI_VERSION}`, "x-opencode-session": randomUUID() },
  });
  return {
    complete: (request) =>
      completeWith("openai-compatible", apiKey, async () => {
        const completion = await client.chat.completions.create({
          model: config.model,
          temperature: request.temperature,
          messages: [{ role: "system", content: request.system }, ...request.messages],
        });
        return completion.choices[0]?.message.content ?? "";
      }),
  };
}

async function completeWith(
  provider: LlmConfig["provider"],
  apiKey: string,
  call: () => Promise<string>,
): Promise<string> {
  let text: string;
  try {
    text = await call();
  } catch (error) {
    throw requestFailed(provider, error, apiKey);
  }
  if (text === "") throw new InvariantError(`${provider}: the response is empty`);
  return text;
}

function requestFailed(provider: LlmConfig["provider"], error: unknown, apiKey: string): InvariantError {
  const status = failureStatus(error);
  const detail = hideKey(failureDetail(error), apiKey);
  if (status === undefined) return new InvariantError(`${provider}: ${detail}`);
  return new InvariantError(`${provider}: HTTP ${status}: ${detail}`);
}

function failureStatus(error: unknown): number | undefined {
  if (error instanceof Anthropic.APIError || error instanceof OpenAI.APIError) return error.status;
  return undefined;
}

function failureDetail(error: unknown): string {
  if (error instanceof Anthropic.APIError)
    return typeof error.apiMessage === "string" ? error.apiMessage : error.message;
  if (error instanceof OpenAI.APIError) return bodyMessage(error.error) ?? error.message;
  return error instanceof Error ? error.message : String(error);
}

function bodyMessage(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("message" in body)) return undefined;
  return typeof body.message === "string" ? body.message : undefined;
}

function hideKey(text: string, apiKey: string): string {
  return text.split(apiKey).join("[REDACTED:api-key]");
}
