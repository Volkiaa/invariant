import { createServer } from "node:http";

const ACTION_USER = { login: "github-actions[bot]", type: "Bot" };

/**
 * Minimal fake of the GitHub REST endpoints that the Action may call. Every request is recorded in `requests`.
 * Supported: pulls files/comments/reviews, issue comments, code-scanning SARIF upload, repo info, git refs/commits/blobs/trees, pulls list/create.
 * Any other route answers 404, so an unexpected call is visible in `requests`.
 */
export async function startFakeGitHub({ prFiles = [], openPulls = [], sarifStatus = 202 } = {}) {
  const state = { requests: [], reviewComments: [], issueComments: [], nextId: 1000 };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://localhost");
    const body = raw ? JSON.parse(raw) : undefined;
    state.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(data === undefined ? "" : JSON.stringify(data));
    };
    const p = url.pathname.replace(/^\/api\/v3/, "");
    const m = (re) => p.match(re);
    let r;
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+$/))
      return send(200, { default_branch: "main", full_name: "acme/app" });
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/files$/)) return send(200, prFiles);
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments$/))
      return send(200, state.reviewComments);
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/reviews$/)) {
      for (const c of body.comments ?? []) state.reviewComments.push({ id: state.nextId++, user: ACTION_USER, ...c });
      return send(200, { id: state.nextId++ });
    }
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/))
      return send(200, state.issueComments);
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/)) {
      const c = { id: state.nextId++, user: ACTION_USER, body: body.body };
      state.issueComments.push(c);
      return send(201, c);
    }
    r = req.method === "PATCH" ? m(/^\/repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/) : null;
    if (r) {
      const c = state.issueComments.find((x) => x.id === Number(r[1]));
      if (!c) return send(404, { message: "Not Found" });
      c.body = body.body;
      return send(200, c);
    }
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/code-scanning\/sarifs$/)) {
      return sarifStatus < 300
        ? send(sarifStatus, { id: "sarif-1" })
        : send(sarifStatus, { message: "Resource not accessible by integration" });
    }
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/git\/ref\/heads\/.+$/))
      return send(200, { object: { sha: "a".repeat(40) } });
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/git\/commits\/\w+$/))
      return send(200, { sha: "a".repeat(40), tree: { sha: "b".repeat(40) } });
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/git\/(blobs|trees|commits)$/))
      return send(201, { sha: String(state.nextId++).padStart(40, "c") });
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/git\/refs$/)) return send(201, { ref: body.ref });
    if (req.method === "GET" && m(/^\/repos\/[^/]+\/[^/]+\/pulls$/)) return send(200, openPulls);
    if (req.method === "POST" && m(/^\/repos\/[^/]+\/[^/]+\/pulls$/))
      return send(201, { number: 7, html_url: "http://example.invalid/pull/7" });
    return send(404, { message: "Not Found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, state, close: () => new Promise((r) => server.close(r)) };
}
