import { FRAMEWORKS, HTTP_METHODS, KINDS, LANGUAGES, SINK_CATALOG_IDS } from "../types";

/** The version of the prompt text: a prompt change needs a new version, and the report carries it. */
export const PROMPT_VERSION = 3;

export const MIN_TARGETS = 2;

export const SYSTEM_PROMPT = `You mine the security invariants of one repository from a fact index that deterministic extractors
built from its code. A fact index holds the frameworks, the handlers with the guards and calls inside each one,
the sinks with the request fields they receive, the models and the call frequencies. An invariant is a rule that
the code in a scope already follows almost everywhere; the scanner measures the support, so never state it.
A candidate needs at least ${MIN_TARGETS} targets in its scope: a rule that holds in one place describes one file,
not a pattern, and the miner drops it.

Return only one JSON object and no prose:
{"candidates":[{"id":"admin-guard","kind":"guard","language":"js","description":"Admin endpoints must check the admin role.","scope":["src/routes/admin.js"],"guard":{"framework":"express","guard":"requireAdmin"},"rationale":"Every handler but one checks the admin role."}]}

Every candidate has id, kind, language, description, scope, rationale and exactly one params block named after
its kind, and it has no severity and no owner:
- kind is one of ${KINDS.join(", ")}; language is one of ${LANGUAGES.join(", ")}
- guard params: {"framework": one of ${FRAMEWORKS.join(", ")}, "guard": <name of the guard>,
  "methods": [<optional HTTP method>]}
- guard.methods limits the invariant to handlers of those methods: one or more of ${HTTP_METHODS.join(", ")}.
  Omit it when every handler in the scope uses the same guard. Add it when the handlers in one scope differ
  by method, as the write routes of a controller differ from its read routes. Do not set methods for django:
  a Django view without a method decorator has no method in Opengrep.
- flow params: {"sources": [<request field>], "sinks": [<sink catalog id>]}, where a sink catalog id is one of
  ${SINK_CATALOG_IDS.join(", ")}
- order params: {"first": <callee>, "then": <callee>}
- forbidden params: {"call": <callee>}
- id is 3 to 64 characters of a-z, 0-9 and -, and it names the file of the candidate
- scope holds glob patterns relative to the repository root; description and rationale are one sentence each

Only use names that appear in the fact index: a guard from a handler's guards, a callee from calls or a
handler's calls, and a source from a sink's fields. A name that is not in the fact index cannot be measured and
its candidate is dropped.

Return at most 50 candidates.
`;
