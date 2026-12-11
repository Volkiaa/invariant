import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeLlm } from "../../test/harness/fake-llm.mjs";
import { InvariantError } from "../errors";
import type { CompletionRequest, LlmConfig } from "../types";
import { createProvider } from "./index";

interface TestServer {
  url: string;
  requests: Record<string, unknown>[];
  headers: IncomingHttpHeaders[];
  close(): Promise<void>;
}

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function startServer(reply: { status: number; body: unknown }): Promise<TestServer> {
  const requests: Record<string, unknown>[] = [];
  const headers: IncomingHttpHeaders[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests.push(JSON.parse(raw));
    headers.push(request.headers);
    response.writeHead(reply.status, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("the test server did not bind a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    headers,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function thrownBy(call: () => unknown): Promise<InvariantError> {
  try {
    await call();
  } catch (error) {
    if (error instanceof InvariantError) return error;
    throw error;
  }
  throw new Error("expected an InvariantError");
}

const REQUEST: CompletionRequest = {
  system: "You mine security invariants.",
  messages: [{ role: "user", content: "the fact index" }],
  temperature: 0,
};

const ANTHROPIC: LlmConfig = { provider: "anthropic", model: "claude-test", api_key_env: "ANTHROPIC_API_KEY" };

const OPENAI: LlmConfig = {
  provider: "openai-compatible",
  model: "gpt-test",
  api_key_env: "OPENAI_API_KEY",
  base_url: "http://127.0.0.1:9",
};

const MESSAGE = {
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-test",
  content: [
    { type: "text", text: '{"candidates"' },
    { type: "text", text: ":[]}" },
  ],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 3 },
};

const COMPLETION = {
  id: "chatcmpl-test",
  object: "chat.completion",
  created: 0,
  model: "gpt-test",
  choices: [{ index: 0, message: { role: "assistant", content: '{"candidates":[]}' }, finish_reason: "stop" }],
};

describe("createProvider", () => {
  it.each([
    ["anthropic", ANTHROPIC, "ANTHROPIC_API_KEY"],
    ["openai-compatible", OPENAI, "OPENAI_API_KEY"],
  ])("%s: throws when the API key env var is empty", async (provider, config, envVar) => {
    const message = `the environment variable ${envVar} is empty; set it to your ${provider} API key`;
    const absent = await thrownBy(() => createProvider(config, {}));
    expect(absent.message).toBe(message);
    expect(absent.exitCode).toBe(2);
    expect((await thrownBy(() => createProvider(config, { [envVar]: "" }))).message).toBe(message);
  });

  it.each(["", "not a url", "file:///etc/passwd"])("throws when base_url is %j", async (baseUrl) => {
    const failure = await thrownBy(() =>
      createProvider({ ...OPENAI, base_url: baseUrl }, { OPENAI_API_KEY: "sk-test" }),
    );
    expect(failure.message).toBe(`llm.base_url "${baseUrl}" is not an http or https URL`);
    expect(failure.exitCode).toBe(2);
  });

  it("openai-compatible without a base_url names the user config", async () => {
    const failure = await thrownBy(() =>
      createProvider(
        { ...OPENAI, base_url: undefined },
        {
          OPENAI_API_KEY: "sk-test",
          XDG_CONFIG_HOME: "/tmp/xdg",
        },
      ),
    );
    expect(failure.message).toBe(
      "llm.base_url is required when provider is openai-compatible; set it in /tmp/xdg/invariant/config.yml",
    );
    expect(failure.exitCode).toBe(2);
  });

  it("anthropic: posts to the Messages API and joins the text blocks", async () => {
    const server = await startServer({ status: 200, body: MESSAGE });
    closers.push(server.close);
    const provider = createProvider({ ...ANTHROPIC, base_url: server.url }, { ANTHROPIC_API_KEY: "sk-ant-test" });

    expect(await provider.complete(REQUEST)).toBe('{"candidates":[]}');
    expect(server.requests[0]).toEqual({
      model: "claude-test",
      max_tokens: 16000,
      system: "You mine security invariants.",
      messages: [{ role: "user", content: "the fact index" }],
    });
  });

  it("openai-compatible: sends the system message first at temperature 0", async () => {
    const llm = await startFakeLlm(['{"candidates":[]}']);
    closers.push(llm.close);
    const provider = createProvider({ ...OPENAI, base_url: llm.url }, { OPENAI_API_KEY: "sk-test" });

    expect(await provider.complete(REQUEST)).toBe('{"candidates":[]}');
    expect(llm.state.requests).toEqual([
      {
        model: "gpt-test",
        temperature: 0,
        messages: [
          { role: "system", content: "You mine security invariants." },
          { role: "user", content: "the fact index" },
        ],
      },
    ]);
  });

  it("openai-compatible: sends the CLI user agent and one session id on every request", async () => {
    const server = await startServer({ status: 200, body: COMPLETION });
    closers.push(server.close);
    const provider = createProvider({ ...OPENAI, base_url: server.url }, { OPENAI_API_KEY: "sk-test" });

    await provider.complete(REQUEST);
    await provider.complete(REQUEST);

    expect(server.headers[0]?.["user-agent"]).toBe("invariant-cli/0.0.0-dev");
    expect(server.headers[0]?.["x-opencode-session"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(server.headers[1]?.["x-opencode-session"]).toBe(server.headers[0]?.["x-opencode-session"]);
  });

  it("openai-compatible: two providers send different session ids", async () => {
    const server = await startServer({ status: 200, body: COMPLETION });
    closers.push(server.close);
    const first = createProvider({ ...OPENAI, base_url: server.url }, { OPENAI_API_KEY: "sk-test" });
    const second = createProvider({ ...OPENAI, base_url: server.url }, { OPENAI_API_KEY: "sk-test" });

    await first.complete(REQUEST);
    await second.complete(REQUEST);

    expect(server.headers[1]?.["x-opencode-session"]).not.toBe(server.headers[0]?.["x-opencode-session"]);
  });

  it("openai-compatible: throws on an empty response", async () => {
    const llm = await startFakeLlm([""]);
    closers.push(llm.close);
    const provider = createProvider({ ...OPENAI, base_url: llm.url }, { OPENAI_API_KEY: "sk-test" });

    expect((await thrownBy(() => provider.complete(REQUEST))).message).toBe("openai-compatible: the response is empty");
  });

  it("anthropic: throws on a response with no text block", async () => {
    const server = await startServer({ status: 200, body: { ...MESSAGE, content: [] } });
    closers.push(server.close);
    const provider = createProvider({ ...ANTHROPIC, base_url: server.url }, { ANTHROPIC_API_KEY: "sk-ant-test" });

    expect((await thrownBy(() => provider.complete(REQUEST))).message).toBe("anthropic: the response is empty");
  });

  it("anthropic: reports the status and server message without the API key", async () => {
    const apiKey = "sk-ant-secret-4242";
    const server = await startServer({
      status: 401,
      body: { type: "error", error: { type: "authentication_error", message: `invalid x-api-key: ${apiKey}` } },
    });
    closers.push(server.close);
    const provider = createProvider({ ...ANTHROPIC, base_url: server.url }, { ANTHROPIC_API_KEY: apiKey });

    const failure = await thrownBy(() => provider.complete(REQUEST));
    expect(failure.exitCode).toBe(2);
    expect(failure.message).toBe("anthropic: HTTP 401: invalid x-api-key: [REDACTED:api-key]");
    expect(failure.message).not.toContain(apiKey);
  });

  it("anthropic: falls back to the SDK message when the error message is not a string", async () => {
    const server = await startServer({
      status: 502,
      body: { type: "error", error: { type: "api_error", message: 42 } },
    });
    closers.push(server.close);
    const provider = createProvider({ ...ANTHROPIC, base_url: server.url }, { ANTHROPIC_API_KEY: "sk-ant-test" });

    const failure = await thrownBy(() => provider.complete(REQUEST));
    expect(failure).toBeInstanceOf(InvariantError);
    expect(failure.message).toMatch(/^anthropic: HTTP 502: /);
  });

  it("openai-compatible: reports the status and server message without the API key", async () => {
    const apiKey = "sk-secret-4242";
    const server = await startServer({
      status: 401,
      body: { error: { message: `bad api key ${apiKey}`, type: "invalid_request_error" } },
    });
    closers.push(server.close);
    const provider = createProvider({ ...OPENAI, base_url: `${server.url}/v1` }, { OPENAI_API_KEY: apiKey });

    const failure = await thrownBy(() => provider.complete(REQUEST));
    expect(failure.message).toBe("openai-compatible: HTTP 401: bad api key [REDACTED:api-key]");
    expect(failure.message).not.toContain(apiKey);
  });

  it("anthropic: reports a network failure", async () => {
    const server = await startServer({ status: 200, body: MESSAGE });
    const url = server.url;
    await server.close();
    const provider = createProvider({ ...ANTHROPIC, base_url: url }, { ANTHROPIC_API_KEY: "sk-ant-test" });

    const failure = await thrownBy(() => provider.complete(REQUEST));
    expect(failure.exitCode).toBe(2);
    expect(failure.message).toBe(`anthropic: Connection to ${new URL(url).host} failed: ECONNREFUSED`);
  });
});
