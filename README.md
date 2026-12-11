# Invariant

Invariant mines your repository's own security invariants, enforces them on every pull request with deterministic Opengrep rules, and gives them to your coding agents as context.

Status: under development. See `docs/milestones/` for the specs of v0.1 (Enforce), v0.2 (Mine) and v0.3 (Agent context).

## Install

Invariant runs on Node 22 or newer. Install the CLI from npm:

```sh
npm install -g invariant-cli
invariant --help
```

From a checkout of this repository, run `pnpm build` and then `node dist/cli.js` in place of `invariant`.

On first use Invariant downloads its pinned Opengrep release and checks the SHA-256 of the binary. It caches the binary in `$XDG_CACHE_HOME/invariant/` (`~/.cache/invariant/` by default).

## Quick start

```sh
cd your-repository
invariant init                          # create .invariant/
$EDITOR .invariant/invariants/no-email-in-logs.yml
invariant check                         # find the violations in today's code
invariant check --update-baseline no-email-in-logs
invariant check                         # now it passes; only new code must comply
invariant status                        # see each invariant and its baseline
```

## Commands

All commands read `.invariant/` in the current directory. Errors go to stderr, prefixed with `invariant:`.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Pass: every invariant holds, or each violation is in the baseline. |
| `1` | Fail: a new violation of a `block` invariant, or a stale invariant. |
| `2` | Error: an invalid file, an unknown id, a failure of Opengrep, a checksum mismatch or a network error. |

### `invariant init`

Creates `.invariant/config.yml`, `.invariant/invariants/`, `.invariant/baseline.json` and `.invariant/rejected.yml`, and adds `.invariant/candidates/` to `.gitignore`. It exits `0`. When `.invariant/` already exists it changes no file and exits `2`.

### `invariant check`

Compiles each invariant to an Opengrep rule and scans the repository. It prints one line per violation, then the baseline count, the stale invariants, the resolved baseline entries and the result.

```sh
invariant check
invariant check --json
invariant check --update-baseline admin-guard no-email-in-logs
invariant check --changed
```

| Flag | Effect |
|---|---|
| `--json` | Print the result as JSON instead of text. |
| `--update-baseline <ids...>` | Write the current violations of these invariants, and only these, to `.invariant/baseline.json`. It exits `0`, or `2` for an unknown id. |
| `--changed` | Scan only the files that differ from `HEAD`. The scan is partial: it writes a notice to stderr and does not report stale invariants. CI runs the full scan. |

The JSON output holds `scan` (`full` or `partial`), `result` (`pass` or `fail`), the `invariants` with `id`, `kind`, `severity`, `status` (`ok`, `violated` or `stale`), `targets`, `holding`, `description` and, for a guard, `guard` with its `framework`, `guard` name and `methods`, the `violations` with `invariant`, `file`, `line`, `fingerprint`, `severity` and `baselined`, and the `resolved_baseline`.

### `invariant status`

Prints one line per invariant with its severity, its status, its support (`holding/targets`) and its description. A guard line also shows its framework, guard name and methods. Each baseline entry follows on its own line. `status --json` prints the same fields plus a `baseline` list of `{file, line, fingerprint}`.

`status` exits `0` even when `check` would fail. It exits `2` on an error, for example an invalid file.

### `invariant compile <id>`

Prints the two Opengrep rules of one invariant, the target rule and the violation rule, as one YAML document. Use it to run the rules with Opengrep yourself or to read what an invariant compiles to. An unknown id exits `2`.

### `invariant mine`

Reads the repository with the deterministic extractors and asks the configured LLM for candidate invariants. It measures every candidate with the same compiler and scanner as `check`, and writes the survivors to `.invariant/candidates/<id>.yml`. `init` puts `.invariant/candidates/` in `.gitignore`, so a candidate becomes part of the repository only when `review` accepts it.

```sh
invariant mine
invariant mine --json
invariant mine --facts
invariant mine --facts --json
invariant mine --dry-run
```

| Flag | Effect |
|---|---|
| `--json` | Print the report as JSON instead of text. |
| `--facts` | Print the fact index and call no LLM. It needs no API key. |
| `--dry-run` | Print the complete request payload as JSON and send no request. It needs no API key. |

The text output lists the prompt version, each candidate with its kind, its support (`holding/targets`) and its outliers, each dropped candidate with its reason, and the counts of skipped candidates. `--json` prints `prompt_version`, the `candidates` with `id`, `kind`, `targets`, `holding` and `outliers` (`file`, `line`), the `dropped` entries with `id`, `reason` and `detail`, and `skipped_rejected` and `skipped_existing`.

`--facts --json` prints the fact index: `version`, `frameworks`, `handlers` (with `framework`, `file`, `line`, `method`, `route`, `guards`, `calls` and `snippet`), `sinks` (with `catalog`, `file`, `line`, `callee`, `fields` and `snippet`), `models` and `calls` (with `callee`, `count` and `files`). It is sorted by file, then line.

`mine` exits `2` on an error, for example an empty key environment variable (the message names the variable and prints no secret), a response that is still invalid after the one retry, or a failure of the provider.

### `invariant review`

Confirms or rejects the candidates in `.invariant/candidates/`.

```sh
invariant review                 # ask about each candidate, in a terminal
invariant review --accept admin-guard
invariant review --accept-all
invariant review --reject no-dangerous-call
```

`--accept <id>` moves the candidate to `.invariant/invariants/<id>.yml` with `severity: block` and adds its current violations to `.invariant/baseline.json`, as `check --update-baseline` does, so a later `check` passes on existing code. `--accept-all` accepts every candidate. `--reject <id>` deletes the candidate and appends the rejection to `.invariant/rejected.yml`; on an existing invariant it also deletes the invariant file and its baseline entries. A later `mine` writes no candidate whose id or shape matches a rejection. The flags are exclusive, and two of them exit `2`.

Without a flag, `review` shows each candidate: its description, its YAML, its support and its outliers with a 3-line snippet. It then asks accept, edit, reject or skip. `edit` opens `$EDITOR` and validates the file again. Without a terminal it exits `2` and names the flags to use.

### `invariant export-agents`

Writes the invariants into an agent file, between the markers `<!-- invariant:start -->` and `<!-- invariant:end -->`, and prints the file it wrote. Each invariant lists its id, kind, severity, scope and description, sorted by id, with the instruction to run `invariant check --changed` before a commit. A guard also lists its framework, guard name and methods. The section holds no timestamp, so a second run changes nothing.

```sh
invariant export-agents
invariant export-agents --target CLAUDE.md
```

| Flag | Effect |
|---|---|
| `--target <file>` | The file to write, relative to the repository root. Default `AGENTS.md`, which the command creates when it is absent. A target outside the root, or one that is not a regular file, exits `2`. |

Text outside the markers is kept. A file with a start marker and no end marker exits `2` and is not changed.

### `invariant mcp`

Starts an MCP server on stdio with two read-only tools. Both take one input, `paths`, an array of paths relative to the repository root.

| Tool | Result |
|---|---|
| `invariants_for_files` | The invariants whose scope matches at least one path, after `exclude`. Each entry has `id`, `kind`, `severity`, `description`, `scope` and `paths`, the requested paths it applies to, and for a guard its `guard` params. |
| `check_files` | The `invariant check --json` result for these files, with `"scan": "partial"`. It reports no stale invariants. |

The server refuses a path outside the repository, and the error result names the path. It exits `2` when the current directory has no valid `.invariant/`.

## Invariant files

An invariant is one file in `.invariant/invariants/`, named `<id>.yml`. Every file has the same fields, and exactly one params block whose key is the kind.

| Field | Meaning |
|---|---|
| `id` | Required. `^[a-z0-9][a-z0-9-]{2,63}$`. Must equal the file name without `.yml`. |
| `kind` | Required. `guard`, `flow`, `order` or `forbidden`. Selects the params block. |
| `language` | Required. `js` (also covers TypeScript) or `python`. |
| `description` | Required. One sentence, shown in the output and in the review comments. |
| `scope` | Required. Globs relative to the repository root. `config.yml` `exclude` also applies. |
| `severity` | `block` (default) or `warn`. A `warn` violation is reported but does not fail `check`. |
| `owner` | Optional. Free text, for example `"@acme/security"`. |
| `guard`, `flow`, `order`, `forbidden` | Required, exactly one. The params of the kind. |

The names in `guard`, `first`, `then` and `call` are dotted identifiers: `^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$`. A segment that is an Opengrep metavariable, such as `$X` or `$REQ_1`, is rejected, because it would match any call. Field names in `flow.sources` are `^[A-Za-z_][A-Za-z0-9_]*$`. Sinks are ids of the Flow sink catalog. An invariant file comes from a pull request, so an invalid name exits `2` before Opengrep runs.

A guard needs one framework: `express`, `fastify`, `nextjs`, `django` or `fastapi`. Its optional `methods` list limits the targets to handlers of those HTTP methods: one or more of `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` and `OPTIONS`, with no repeats. Omit `methods` to cover every handler of the framework in scope. Django rejects `methods`, because a view without a method decorator has no HTTP method in Opengrep.

### Guard

Every handler in a scope calls a given guard.

```yaml
id: admin-guard
kind: guard
language: js
description: Admin endpoints must check the admin role.
scope: ["src/routes/admin.js"]
severity: block
guard: { framework: express, guard: requireAdmin }
```

Use `methods` when the handlers in one file differ by method, so the write routes need the guard and the read routes do not:

```yaml
id: article-write-auth
kind: guard
language: js
description: Article write routes must require authentication.
scope: ["src/controllers/article.controller.ts"]
severity: block
guard: { framework: express, guard: auth.required, methods: [POST, PUT, PATCH, DELETE] }
```

### Flow

Data from a given source never reaches a given sink.

```yaml
id: no-email-in-logs
kind: flow
language: js
description: User email addresses are PII and must never reach the logs.
scope: ["src/routes/**"]
flow: { sources: [email], sinks: [log] }
```

### Order

A given call happens before another given call.

```yaml
id: webhook-verified-first
kind: order
language: js
description: A webhook body is parsed only after its signature is verified.
scope: ["src/routes/**"]
order: { first: verifySignature, then: JSON.parse }
```

### Forbidden

A given call never appears in a scope.

```yaml
id: no-dangerous-call
kind: forbidden
language: js
description: child_process.exec must not be used.
scope: ["src/**"]
forbidden: { call: child_process.exec }
```

## Flow sink catalog

`flow.sinks` takes one or more of these 4 ids. Each id holds the calls that count as a sink.

| Id | JavaScript | Python |
|---|---|---|
| `log` | `console.log`, `console.info`, `console.warn`, `console.error`, `console.debug`, `logger.log`, `logger.info`, `logger.warn`, `logger.error`, `logger.debug`, `log.log`, `log.info`, `log.warn`, `log.error`, `log.debug` | `logging.debug`, `logging.info`, `logging.warning`, `logging.error`, `logging.exception`, `logging.critical`, `logger.debug`, `logger.info`, `logger.warning`, `logger.error`, `logger.exception`, `logger.critical`, `print` |
| `http-response` | `res.json`, `res.send`, `reply.send`, `Response.json`, `NextResponse.json` | `JsonResponse`, `HttpResponse`, `JSONResponse` |
| `analytics` | `analytics.track`, `posthog.capture`, `mixpanel.track` | `analytics.track`, `posthog.capture` |
| `error-report` | `Sentry.captureException`, `Sentry.captureMessage`, `Sentry.setUser`, `Sentry.setContext` | `sentry_sdk.capture_exception`, `sentry_sdk.capture_message`, `sentry_sdk.set_user`, `sentry_sdk.set_context` |

## Configuration

`.invariant/config.yml` is written by `init` and read by every command, `mine` included:

```yaml
version: 1
exclude: ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5 }
mining: { min_support: 0.8 }
```

| Field | Meaning |
|---|---|
| `version` | Required. `1`. |
| `exclude` | Required. Globs, relative to the repository root, that no invariant and no extractor reads. |
| `llm.provider` | Required. `anthropic` or `openai-compatible`. |
| `llm.model` | Required. The model id that the provider serves. |
| `mining.min_support` | Default `0.8`. A number from `0` to `1`. A candidate is dropped as `low-support` when its `holding/targets` is below it. |

The repository config chooses the provider and the model only. It cannot set the LLM server or the key environment variable: a cloned repository must not decide where your key goes. Setting `llm.base_url` or `llm.api_key_env` there exits `2` and names your user config.

### User config

The LLM server and the API key come only from your own config, `$XDG_CONFIG_HOME/invariant/config.yml` (`~/.config/invariant/config.yml` when `XDG_CONFIG_HOME` is unset or relative). The file is optional:

```yaml
llm:
  provider: openai-compatible
  base_url: "http://127.0.0.1:8080/v1"
  api_key_env: MY_LLM_KEY
```

| Field | Meaning |
|---|---|
| `llm.provider` | Overrides the repository's provider. Required with `llm.base_url`, so a repository cannot choose which key goes to your server. |
| `llm.model` | Optional. Overrides the repository's model. |
| `llm.base_url` | Optional. An `http` or `https` URL, for example a proxy or a local server. Required for `openai-compatible`. |
| `llm.api_key_env` | Optional. The name of the environment variable that holds the API key. It defaults to `ANTHROPIC_API_KEY` for `anthropic` and `OPENAI_API_KEY` for `openai-compatible`. The key never comes from a config file or a flag. |

Only `mine` reads the user config. An invalid user config makes `mine` exit `2` and names the file.

## Mining

`mine` turns the code into a fact index, asks the LLM for candidates, and measures each candidate with Opengrep, so the support and the outliers never come from the LLM. The pipeline is: facts, redact, LLM, candidate validation, compile and scan, drop, write `.invariant/candidates/<id>.yml`.

A candidate is dropped with a reason: `invalid` when it does not match the invariant schema or its guard cannot compile, `stale` when its scope matches zero targets, `few-targets` when its scope matches only 1 target, and `low-support` when `holding/targets` is below `mining.min_support` (`0.8` by default). A rule that holds in one place describes one file, not a pattern. Candidates whose id or shape is in `.invariant/rejected.yml`, or that already exist as an invariant, are skipped and counted. `--dry-run` prints the request instead of sending it.

### What the LLM receives

The request has a system prompt with the response schema, the four kinds, the sink catalog and the rule that every name must appear in the fact index. The user message is the redacted fact index as JSON: for each handler and each sink, the file, the line, the route or the request fields, the guards or calls, and a snippet of the fact's own lines. A snippet is at most 20 lines. The miner never sends a whole file. The payload sets temperature `0`; the Anthropic adapter omits sampling parameters, which the pinned SDK rejects.

Before the payload leaves the machine, secrets become typed placeholders: AWS access keys, GitHub tokens, private key blocks, JWTs, Slack tokens, and the string literals of `password=`, `secret=` and `token=` assignments. An AWS key in a route, for example, appears as `[REDACTED:aws-access-key]`. Read the payload with `invariant mine --dry-run` before the first real run.

When the response is not valid, the miner retries once with the invalid response and the validation error, and a second invalid response exits `2` with the error and the raw response on stderr.

The repository chooses only the provider and the model. The LLM server and the key environment variable come only from your user config, so a repository cannot send your key to a server of its choosing.

The Action can mine on a schedule and open a pull request with the candidates, see [GitHub Action](#github-action).

## Baseline workflow

An invariant that you adopt today usually fails on code that already exists. Put those violations in the baseline, so only new code must comply.

1. Write the invariant and run `invariant check`. It exits `1` and lists the violations.
2. Run `invariant check --update-baseline <id>` for each invariant. The command writes their current violations to `.invariant/baseline.json` and exits `0`.
3. Run `invariant check` again. It exits `0` and counts the entries as baselined.
4. Commit the invariant and `.invariant/baseline.json`. A baseline entry stays visible in `invariant status` until someone fixes it.

A violation that the baseline does not hold is a new violation. `check` exits `1` on it, and the Action comments on it.

A fingerprint ignores line numbers and runs of whitespace, so a moved violation stays baselined.

A **stale invariant** is an invariant whose scope matches zero targets. It protects nothing, so a full `check` fails on it with `Stale: <id>`. Fix the scope after a refactor instead of deleting the invariant.

A **resolved entry** is a baseline entry whose violation is gone. `check` prints it as `Resolved: ...` and passes. `invariant check --update-baseline <id>` then drops it from the baseline.

## Agent context

A coding agent writes code without knowing the repository's invariants, so it learns about them when CI fails. Invariant gives it the invariants before it writes, and a fast check while it works. CI keeps the full scan, so a partial check never hides a violation from CI.

### Claude Code

Register the server in the repository:

```sh
claude mcp add invariant -- invariant mcp
```

Or commit a `.mcp.json`, so every agent that reads the file gets the two tools:

```json
{
  "mcpServers": {
    "invariant": {
      "command": "invariant",
      "args": ["mcp"]
    }
  }
}
```

The agent calls `invariants_for_files` with the files it is about to edit, which returns the invariants whose scope matches them, with their descriptions. Before it commits, it calls `check_files` with the same paths. On a checkout of this repository, use `"command": "node", "args": ["dist/cli.js", "mcp"]` instead.

### Agents without MCP

```sh
invariant export-agents                  # writes the section into AGENTS.md
invariant export-agents --target CLAUDE.md
```

Commit the file. The section changes only when an invariant changes, so no agent reads an out-of-date list.

### Pre-commit hook

`.git/hooks/pre-commit`, made executable with `chmod +x .git/hooks/pre-commit`:

```sh
#!/bin/sh
invariant check --changed
```

The hook scans only the files that differ from `HEAD`, so a commit stays fast, and it fails on a new violation. It needs `invariant` on `PATH`. The full scan stays in CI.

## GitHub Action

### Check mode

The default mode runs `invariant check` on every pull request. It posts one review with an inline comment for each new violation that the diff adds, and it creates or updates one summary comment with the result table, the new violations outside the diff and the stale invariants. It uploads the violations to code scanning as SARIF, writes the job summary and fails the job when `check` fails.

A pull request from a fork gets no review and no comment; the result goes to the job summary only.

```yaml
name: Invariant
on: [pull_request]
permissions:
  contents: read
  pull-requests: write
  security-events: write
jobs:
  invariant:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Volkiaa/invariant@main
        with:
          mode: check
          github-token: ${{ github.token }}
```

### Scheduled mining

`mode: mine` runs on a schedule. It mines the default branch and opens one pull request with the candidates.

```yaml
name: Invariant mining
on:
  schedule: [{ cron: "0 6 * * 1" }]
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  mine:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Volkiaa/invariant@main
        with:
          mode: mine
          github-token: ${{ github.token }}
          llm-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

The job writes `.invariant/invariants/<id>.yml` with `severity: block` for each candidate and updates `.invariant/baseline.json` with its outliers, on the branch `invariant/mine-<yyyymmdd>`. It opens one pull request titled `Invariant: <n> new candidates`, whose body lists each candidate with its kind, its support as `holding/targets` and its outliers, and how to reject one. Merging the pull request confirms the candidates. To reject one, check out the branch, run `invariant review --reject <id>` and push, which records the rejection in `.invariant/rejected.yml`.

When there is nothing new, the job creates no branch and no pull request and exits `0`. When a pull request with a head branch that starts with `invariant/mine-` in this repository is already open, the job skips the run and says so in the job summary. When the default branch moved after the checkout, the run fails instead of committing on a stale base. The job reads the provider and the model from `.invariant/config.yml`, writes a user config with the `llm-base-url` input and that provider under `RUNNER_TEMP`, and needs `contents: write` to create the branch and the commit, and `pull-requests: write` to open the pull request.

### Inputs and permissions

| Input | Default | Meaning |
|---|---|---|
| `mode` | `check` | `check` reports the result on a pull request; `mine` proposes candidates and opens a pull request. |
| `github-token` | `${{ github.token }}` | Token for the GitHub API. |
| `llm-api-key` | none | The API key for the provider that `mine` uses. The Action puts it into the resolved key environment variable (`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`). Required for `mode: mine`. |
| `llm-base-url` | none | The base URL of the LLM server. The Action writes it to a user config under `RUNNER_TEMP` and sets `XDG_CONFIG_HOME` to it, so no repository file decides where the key goes. Required for `openai-compatible`. |

Check mode needs `contents: read` to read the repository, `pull-requests: write` for the review and the summary comment, and `security-events: write` for the SARIF upload. Mining needs `contents: write` and `pull-requests: write`. Without the permissions the job fails. A mined key is masked in the log.

## Development

```sh
nix develop      # or: Node 22 and pnpm
pnpm install
make check       # lint, typecheck, test
pnpm build       # dist/cli.js and dist/action.js
pnpm acceptance  # the acceptance scripts of the milestones
```

## License

Apache-2.0
