# M2 Mine

**Status:** TODO

## Announcement
Invariant 0.2 finds your repository's security invariants for you. `invariant mine` reads your routes, handlers, log calls and webhooks with deterministic extractors. An LLM then proposes candidate invariants from these facts. Opengrep measures each candidate on your real code, for example "47 of 48 admin handlers call `requireAdmin`", and lists the outliers. You confirm or reject each candidate with `invariant review`. A rejected candidate does not come back. Teams can run mining on a schedule in the GitHub Action, which opens a pull request with the new candidates. The LLM gets only redacted facts and short snippets, never whole files, and `--dry-run` shows the exact payload.

## Problem
A team that adopts M1 must write every invariant by hand. The rules are unwritten, so the team does not know which ones to write, and the outliers are hidden in the code.

## Solution
Invariant reads the code and proposes the rules that the code already follows almost everywhere, with the evidence. The human only decides. The LLM proposes, and Opengrep measures, so a support number never comes from the LLM (ADR 0002).

## Scenarios
Each scenario runs on a temporary git copy of a fixture (without `expected.json`). The offline runs use the fake OpenAI-compatible server in `test/harness/`. It serves a recorded response that holds the fixture's 4 invariants from `expected.json` as candidates, plus 3 bad candidates:
- `superuser-guard`: a Guard with guard `requireSuperuser` (or `require_superuser`) and the admin scope, which has low support.
- `ghost-forbidden`: a Forbidden with scope `does-not-exist/**`, which is stale.
- `bad-name`: a Forbidden with call `exec("x")`, which is invalid.

**S1 - First mining, solo.** The user runs `invariant init`, sets the provider to the OpenAI-compatible fake in `config.yml` and runs `invariant mine`. The report shows 4 candidates, each with its support and outliers, and 3 dropped candidates, each with a reason. `.invariant/candidates/` holds 4 files. The user runs `invariant review --accept admin-guard` and `invariant review --reject no-dangerous-call`. `admin-guard` is now an invariant, and its outlier is in the baseline. `invariant check` passes for it.

**S2 - Mining again.** From the end of S1, the user runs `invariant mine` again with the same recorded response. `admin-guard` is skipped because it already exists, and `no-dangerous-call` is skipped because it was rejected. The other 2 candidates come back.

**S3 - What the LLM sees.** The user runs `invariant mine --dry-run` on `express-app`. The payload is printed, and no request reaches the server. The AWS example key in `src/routes/admin.js` appears as `[REDACTED:aws-access-key]`. The text of `src/lib/unused.js` does not appear.

**S4 - Scheduled mining for a team.** The Action runs with `mode: mine` on a `schedule` event. It creates the branch `invariant/mine-<yyyymmdd>` with the 4 candidates as invariant files and their outliers in the baseline. It opens a PR whose body lists each candidate with its support and outliers, and how to reject one. A second run while that PR is open opens no new PR.

**S5 - Live mining.** S1's `mine` step runs on `express-app` with the real Anthropic API and the default model.

## Acceptance criteria
- **C1** - `mine --facts --json` on each fixture prints the fact index without any LLM call. `frameworks` contains the fixture's framework. `handlers` contains each admin handler of the guard scope, with its `file`, `line` (the line that M1 reports for that handler), `route` (null for Django) and `method`. The guarded handlers list the guard name in `guards`, and the outlier handler does not. `sinks` contains the `ref:x2` call with catalog `log` and `email` in `fields`. `calls` contains the order invariant's `first` and `then` names and the forbidden call.
- **C2** - `mine --json` with the fake LLM writes `.invariant/candidates/<id>.yml` for the fixture's 4 invariants. Each file is a valid invariant file (M1 schema) that is equal to the recorded candidate without `rationale`. The JSON report lists each candidate with `targets`, `holding` and `outliers` (`file`, `line`) equal to `expected.json` and its markers.
- **C3** - The same report lists in `dropped`: `superuser-guard` with reason `low-support`, `ghost-forbidden` with reason `stale` and `bad-name` with reason `invalid`. No candidate file exists for them. A candidate is low-support when `holding / targets` is below `mining.min_support` in `config.yml` (default 0.8).
- **C4** - The request to the LLM has `temperature` 0. Its messages contain the fact index. They contain no line of `src/lib/unused.js` (the sentinel `INVARIANT_SENTINEL_NOT_A_FACT` is absent), and no code snippet longer than 20 lines.
- **C5** - `mine --dry-run` prints the full request payload as JSON, sends no request (the fake server records zero requests) and exits 0. The AWS example key `AKIAIOSFODNN7EXAMPLE` does not appear, and `[REDACTED:aws-access-key]` does. Redaction also covers GitHub tokens, private key blocks, JWTs, Slack tokens and generic `password=`, `secret=` and `token=` assignments of string literals.
- **C6** - When the first response is not valid against the candidate schema, the miner sends one retry. The retry has the messages of the first request, then the invalid response as an `assistant` message, then a `user` message that starts with `Your response was invalid:` and holds the validation error. When the retry is valid, `mine` succeeds. When both responses are invalid, `mine` exits 2, prints the validation error and the raw response to stderr, and writes no candidate file.
- **C7** - `review --accept <id>` moves the candidate to `.invariant/invariants/<id>.yml` with `severity: block`, and adds its current violations to `baseline.json` as `--update-baseline` does. A later `check` passes. `review --accept-all` accepts all candidates.
- **C8** - `review --reject <id>` deletes the candidate and appends `{id, kind, key, rejected_at}` to `rejected.yml`. `key` is `sha256:` + the hex SHA-256 of the canonical JSON (keys sorted at every level, no whitespace) of `{kind, language, scope (sorted), <kind>: params}`. On an existing invariant, `review --reject <id>` also deletes the invariant file and its baseline entries.
- **C9** - A later `mine` writes no candidate whose `id` or `key` is in `rejected.yml`, or whose `id` or `key` equals an existing invariant. It reports the counts as `skipped_rejected` and `skipped_existing`.
- **C10** - `review` with no flag in a terminal shows each candidate (description, YAML, support, outliers with a 3-line snippet) and asks: accept, edit (opens `$EDITOR`, then validates the file again), reject or skip. This is checked by hand at acceptance. With no terminal and no flag, `review` exits 2 and says which flags to use.
- **C11** - When the env var named in `llm.api_key_env` is empty, `mine` exits 2 with a message that names the env var and does not print any secret. `mine --dry-run` and `mine --facts` need no key.
- **C12** - Action, `mode: mine`, `schedule` event, fake GitHub API: the Action creates blobs, a tree, a commit and the ref `refs/heads/invariant/mine-<yyyymmdd>` through the Git Data API. The tree holds the 4 invariant files and the updated `baseline.json`. It opens a PR whose body contains each candidate id and its support as `holding/targets`, and contains `invariant review --reject <id>`. The Action needs the `llm-api-key` input, `contents: write` and `pull-requests: write`.
- **C13** - When an open PR with a head branch that starts with `invariant/mine-` exists, the Action creates no branch and no PR, and it says so in the job summary. When mining finds no new candidate, it creates no branch and no PR, and it exits 0.
- **C14** - Live (opt-in with `INVARIANT_LIVE=1` and `ANTHROPIC_API_KEY`): `mine --json` on `express-app` with the `anthropic` provider exits 0. Its candidates include a Guard whose guard is `requireAdmin`, whose outliers include the `ref:x1` line, and whose support is 3/4.
- **C15** - The README documents `mine` (with `--facts` and `--dry-run`), `review`, the `llm` and `mining` sections of `config.yml`, what is sent to the LLM, and the scheduled mining workflow.
- **C16** - `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0, and `dist/` is current (M1 C21).

## Implementation decisions

**Modules.** The `llm-payload-redacted` check applies to `llm` and `miner`. The `opengrep-only-via-engine` check applies to the extractors.

| Module | Responsibility | Interface (summary) |
|---|---|---|
| `extractors/detect` | Find the frameworks from `package.json` dependencies (`express`, `fastify`, `next`) and from `requirements*.txt` and `pyproject.toml` (`django`, `fastapi`) | `detectFrameworks(root)` → framework ids |
| `extractors/<framework>` | One Opengrep rule pack and a TypeScript post-processor for each framework, which give handlers | `extract(root, matches)` → partial `FactIndex` |
| `extractors/common` | The sinks (from the M1 catalog), the call frequencies and the snippets, for each language | same |
| `facts` | Merge the partial indexes, sort them, keep the snippet limits | `buildFactIndex(root)` → `FactIndex` |
| `llm` | The provider interface and two adapters: `anthropic` (`@anthropic-ai/sdk`) and `openai-compatible` (`openai` with `base_url`) | `complete({system, messages, temperature: 0})` → text |
| `redact` | Regex secret redaction with typed placeholders | `redact(text)` → text |
| `miner` | Prompt, validation and retry, compile, measure with `checker`, filter, write the candidates | `mine({root, dryRun})` → `MiningReport` |
| `review` | Accept, reject and the interactive flow (`@inquirer/prompts`) | `accept(id)`, `reject(id)`, `interactive()` |
| `action/mine` | The scheduled mining PR through the Git Data API | `runMine(env)` |

**Fact index** (`mine --facts --json`). It is sorted by file, then line, so it is stable:

```json
{
  "version": 1,
  "frameworks": ["express"],
  "handlers": [{ "framework": "express", "file": "src/routes/admin.js", "line": 8, "method": "GET", "route": "/admin/users",
                 "guards": ["requireAdmin"], "calls": ["db.users.all", "res.json"], "snippet": "..." }],
  "sinks": [{ "catalog": "log", "file": "src/routes/users.js", "line": 15, "callee": "logger.info", "fields": ["email"], "snippet": "..." }],
  "models": [{ "file": "...", "line": 1, "name": "User", "fields": ["email", "password"] }],
  "calls": [{ "callee": "verifySignature", "count": 2, "files": ["src/routes/webhooks.js"] }]
}
```

`guards` lists the names that the M1 guard rules count as applied (middleware, decorators, `Depends`, hooks, and a body call for the frameworks where M1 counts one). `calls` lists each callee that occurs in 2 or more places, and each callee that is in the Forbidden suggestion list (`eval`, `exec`, `child_process.*`, `os.system`, `subprocess.*` with `shell=True`, `pickle.loads`, `yaml.load`, `Function`). A snippet has at most 20 lines, and it contains only the lines of its fact.

**Candidate response schema** (the LLM must return only this JSON): `{"candidates": [<invariant without severity and owner> + {"rationale": string}]}`, with at most 50 candidates. The system prompt holds the schema, the 4 kinds, the sink catalog and the rule that names come from the fact index. The prompt text is a versioned constant, and its version is in the report.

**Mining pipeline**: facts → redact → LLM (temperature 0) → zod validation (one retry) → M1 schema validation of each candidate (`invalid` on failure) → compile and `runCheck` on the candidate → drop `stale` (zero targets), `few-targets` (one target) and `low-support` → drop rejected and existing ids and keys → write `.invariant/candidates/<id>.yml`. The report:

```json
{ "prompt_version": 1, "candidates": [{ "id": "admin-guard", "kind": "guard", "targets": 4, "holding": 3, "outliers": [{ "file": "src/routes/admin.js", "line": 22 }] }],
  "dropped": [{ "id": "bad-name", "reason": "invalid", "detail": "..." }], "skipped_rejected": 0, "skipped_existing": 0 }
```

**config.yml** gains `mining: { min_support: 0.8 }`. `llm.provider` is `anthropic` or `openai-compatible`. `llm.base_url` is required for `openai-compatible`. The API key comes only from the env var named in `llm.api_key_env`.

**Scheduled mining PR.** The branch is `invariant/mine-<yyyymmdd>`, based on the default branch head. The commit holds the accepted form of each candidate (`severity: block`) and the baseline with their outliers, so a merge of the PR confirms the candidates. To reject a candidate, a reviewer runs `invariant review --reject <id>` on the branch and pushes. This records the rejection in `rejected.yml`. The PR title is `Invariant: <n> new candidates`.

## Testing decisions
- **Seam 1, the CLI**: `acceptance/m2-mine.mjs` runs `mine`, `review` and `check` on fixture copies, with `config.yml` pointing to the fake LLM server in `test/harness/`. It asserts the JSON reports, the files and the requests that the fake recorded. It covers C1–C9 and C11.
- **Seam 2, the Action**: `dist/action.js` with `mode: mine`, a `schedule` event and the fake GitHub API, which records Git Data and PR calls. It covers C12–C13.
- **Live**: with `INVARIANT_LIVE=1` and `ANTHROPIC_API_KEY`, the script runs C14 with the real API.
- Each extractor has unit tests on its fixture, at the `buildFactIndex` seam. The miner has unit tests with the fake LLM server, at the `mine()` seam. Redaction has a table test for each secret type.
- C10 (the interactive flow) is checked by hand.

## Out of scope
- Mining with whole-file context, or with embeddings of the repo.
- Free-form candidates, or candidates of a fifth kind.
- Re-mining only the changed files. Each `mine` reads the whole repo.
- An automatic merge of the mining PR.
- Providers other than Anthropic and OpenAI-compatible endpoints.
