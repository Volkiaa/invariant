import { createServer } from "node:http";

/** Fake OpenAI-compatible chat completions server. Serves `responses` in order (the last one repeats) and records each request body. */
export async function startFakeLlm(responses) {
  const state = { requests: [] };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) {
      res.writeHead(404).end();
      return;
    }
    const body = JSON.parse(raw);
    state.requests.push(body);
    const content = responses[Math.min(state.requests.length - 1, responses.length - 1)];
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: `chatcmpl-${state.requests.length}`,
        object: "chat.completion",
        created: 0,
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    state,
    close: () => new Promise((r) => server.close(r)),
  };
}

/** The recorded mining response for a fixture: its 4 expected invariants as candidates, plus 3 bad candidates. */
export function recordedCandidates(expected) {
  const strip = ({ severity, owner, ...rest }) => ({ ...rest, rationale: "Observed in most of the code." });
  const good = expected.invariants.map((e) => strip(e.invariant));
  const guard = expected.invariants.find((e) => e.invariant.kind === "guard").invariant;
  const lang = expected.language;
  return {
    good,
    content: JSON.stringify({
      candidates: [
        ...good,
        {
          ...strip(guard),
          id: "superuser-guard",
          guard: { ...guard.guard, guard: lang === "js" ? "requireSuperuser" : "require_superuser" },
        },
        {
          id: "ghost-forbidden",
          kind: "forbidden",
          language: lang,
          description: "Nothing here.",
          scope: ["does-not-exist/**"],
          forbidden: { call: "eval" },
          rationale: "x",
        },
        {
          id: "bad-name",
          kind: "forbidden",
          language: lang,
          description: "Bad name.",
          scope: ["**"],
          forbidden: { call: 'exec("x")' },
          rationale: "x",
        },
      ],
    }),
  };
}
