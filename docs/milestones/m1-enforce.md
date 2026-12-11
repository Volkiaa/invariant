# M1 Enforce

**Status:** TODO

## Announcement
Invariant 0.1 enforces your repository's own security rules on every pull request. You write an invariant in `.invariant/invariants/`: a Guard, Flow, Order or Forbidden rule, for JavaScript/TypeScript (Express, Fastify, Next.js) or Python (Django, FastAPI). `invariant check` compiles each invariant to an Opengrep rule, scans the full repository and fails on each new violation. The violations that exist when you adopt an invariant go to a baseline, so only new code must comply. An invariant that matches nothing fails as stale, so a refactor cannot silently remove your protection. The GitHub Action posts the violations as review comments and uploads them to code scanning.

## Problem
Each application has security rules that a generic scanner does not know: "every admin route calls `requireAdmin`", "user emails never reach the logs", "a webhook body is parsed only after its signature is verified". These rules live in the heads of senior engineers. A new developer or a coding agent breaks them, and review does not always catch it.

## Solution
The user writes the rules as invariants in the repository and reviews them like code. Invariant compiles them to deterministic Opengrep rules and enforces them locally and in CI. No LLM runs in this path (ADR 0002). The output tells the user which invariant broke, where, and why the invariant exists.

## Scenarios
All scenarios run on a temporary git copy of a fixture app under `fixtures/` (without its `expected.json`). The invariants are the ones listed in that fixture's `expected.json`. An outlier is the line that has the marker given in `expected.json` (`ref:x1` ... `ref:x4`).

**S1 - Adopt invariants on an existing app.** The user runs `invariant init` in `express-app`. They write the 4 invariants from `expected.json` into `.invariant/invariants/`. They run `invariant check`. The check fails and shows 4 violations, one on each marker line, with the description of each invariant. They run `invariant check --update-baseline admin-guard no-email-in-logs webhook-verified-first no-dangerous-call`. They run `invariant check` again, and it passes. `invariant status` lists the 4 baseline entries.

**S2 - A new violation after adoption.** From the end of S1, the user adds a new admin route without `requireAdmin` to `src/routes/admin.js`. `invariant check` fails. It shows only the new route as a new violation. The 4 baselined violations are shown as baselined.

**S3 - A refactor makes an invariant stale.** From the end of S1, the user renames `src/routes/admin.js` to `src/routes/backoffice.js`. `invariant check` fails, and it names `admin-guard` as a stale invariant that matches zero targets.

**S4 - The same rules in Python.** S1 runs on `fastapi-app` and `django-app` with their own `expected.json`, and the result is the same.

**S5 - Pull request in CI.** A PR on a repo with the S1 baseline adds an admin route without the guard. The Action fails the job. It posts one inline review comment on the new route. It creates one summary comment. It uploads SARIF that has the violation. A second run on the same PR edits the summary comment and does not post the inline comment again.

**S6 - Live pull request.** S5 runs on the real GitHub repo `Volkiaa/invariant-sandbox`, with the Action from the commit under test.

## Acceptance criteria
The CLI is `node dist/cli.js` after `pnpm build`. The Action is `node dist/action.js`. "JSON output" means the stdout of a command run with `--json`.

- **C1** - `invariant init` in a git repo with no `.invariant/` creates `.invariant/config.yml`, `.invariant/invariants/`, `.invariant/baseline.json` (`{"version":1,"entries":[]}`) and `.invariant/rejected.yml` (an empty list), and it adds `.invariant/candidates/` to `.gitignore`. It exits 0.
- **C2** - `invariant init` when `.invariant/` exists exits 2, prints a message that names `.invariant/` to stderr, and changes no file.
- **C3** - For each of the 5 fixtures, with the 4 invariants of its `expected.json`, `check --json` reports exactly one violation for each invariant. The violation's `file` and `line` are the file and line of that invariant's marker. `result` is `"fail"`, and the exit code is 1.
- **C4** - In the C3 runs, each entry of `invariants` in the JSON output has the `targets` and `holding` values of `expected.json`, and `status` is `"violated"`.
- **C5** - `check --update-baseline <id>...` writes the current violations of the named invariants (and only those) to `baseline.json`, sorted by invariant, file and fingerprint. A later `check --json` marks them `"baselined": true`, has `result` `"pass"`, and exits 0.
- **C6** - After C5, a new admin route without the guard gives exactly one violation with `"baselined": false`. `result` is `"fail"`, and the exit code is 1.
- **C7** - After C5, 3 blank lines inserted at the top of each file that has a marker change no fingerprint. `check` still passes.
- **C8** - After C5, a fix of the `ref:x4` line (the line is removed) puts that entry in `resolved_baseline` of the JSON output. `result` stays `"pass"`. `check --update-baseline no-dangerous-call` then removes the entry from `baseline.json`.
- **C9** - A violation of an invariant with `severity: warn` appears in `violations` with `"severity": "warn"`. It does not make `result` `"fail"`.
- **C10** - An invariant whose scope matches zero targets has `status` `"stale"`. `result` is `"fail"` and the exit code is 1, for `severity: block` and for `severity: warn`.
- **C11** - Each of these invariant files makes every command that loads invariants exit 2 before Opengrep runs. The stderr names the file and the field: an unknown `kind`; an `id` that differs from the file name; a call or guard name that is not a dotted identifier (for example `requireAdmin(); $X`); a field name in `flow.sources` that is not an identifier; a `flow.sinks` entry that is not in the catalog; two params blocks or none; an unknown top-level field.
- **C12** - `invariant compile <id>` prints a YAML document with a `rules` list of exactly two Opengrep rules, the target rule and the violation rule. `opengrep scan --config <that file> --json <fixture>` exits 0 and reports no errors. An unknown id exits 2.
- **C13** - `status --json` lists each invariant with `status`, `targets`, `holding` and a `baseline` list of `{file, line, fingerprint}`. It exits 0 when `check` would fail, and it exits 2 only on an invalid file.
- **C14** - With an empty cache directory (`XDG_CACHE_HOME` points to a new empty directory), the first command that needs Opengrep downloads the pinned release and verifies its SHA-256. When the cached binary is then changed by one byte, the next command exits 2 with a message that contains `checksum mismatch`, and it does not run the binary.
- **C15** - Action, `pull_request` event, with the S5 setup and the fake GitHub API: the job exits 1. The fake API receives one review with one inline comment on the new route's line. The comment holds the invariant id, its description and a hidden fingerprint marker. The fake API also receives one issue comment that starts with `<!-- invariant:summary -->`, and one SARIF upload whose decoded log has exactly one result with `ruleId` `admin-guard`.
- **C16** - A second Action run on the same PR state posts no new inline comment. It updates the summary comment in place (a PATCH) and does not create a new one.
- **C17** - The S5 setup is used, but `no-email-in-logs` is not baselined. The `ref:x2` violation in `src/routes/users.js`, a file that the PR does not change, is listed in the summary comment. It does not get an inline comment. The new admin route still gets its inline comment.
- **C18** - A PR from a fork (`head.repo.full_name` differs from `base.repo.full_name`): the Action posts no review and no issue comment. It writes the result table to the file in `GITHUB_STEP_SUMMARY`. It exits 1 when `check` fails. A SARIF upload that the API refuses with 403 is a warning on fork PRs only. On any other PR it fails the job.
- **C19** - A PR with no new violation: the Action exits 0. The summary comment contains `All invariants hold.`
- **C20** - Live (opt-in with `INVARIANT_LIVE=1`): S6 on `Volkiaa/invariant-sandbox`. The workflow run concludes `failure`. The PR has one review comment from the Action. Code scanning has one open alert with rule id `admin-guard` on the PR's ref.
- **C21** - `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0. `pnpm build` followed by `git diff --exit-code dist/` exits 0 (the committed Action bundle is current). The repo's own CI workflow runs these steps on each PR.
- **C22** - The README documents `init`, `check`, `status` and `compile`, the invariant file format for the 4 kinds, the Flow sink catalog, the baseline workflow and the Action's inputs and permissions.

## Implementation decisions

**Package.** One npm package, `invariant-cli`, with the bin `invariant`. It uses Node 22, ESM and strict TypeScript. The source has one folder for each module under `src/`. `pnpm build` uses esbuild to produce `dist/cli.js` and `dist/action.js`. `dist/` is committed, because GitHub runs the Action from the repo. `action.yml` is at the repo root with `runs.using: node24`. The runtime dependencies are exactly those of the grill (Q37), pinned to exact versions.

**Modules and their contracts.** The `no-llm-in-enforcement` check forbids the enforcement modules to import from `llm`.

| Module | Responsibility | Interface (summary) |
|---|---|---|
| `schema` | Parse and validate the files in `.invariant/` | `loadProject(root)` → `{config, invariants, baseline, rejected}`, or a thrown `InvariantFileError(file, field, message)` |
| `engine` | The only owner of Opengrep: download, checksum, run, parse | `ensureOpengrep()` → path; `scan({rules, root, files?})` → `Match[]` (`ruleId`, `file`, `startLine`, `matchedText`) |
| `compilers/<kind>` | One compiler for each kind and language, invariant → `{targetRule, violationRule}` | `compile(invariant)` → two Opengrep rule objects; a pure function |
| `compilers/catalog` | The Flow sink catalog and the source patterns | data only |
| `baseline` | Fingerprints, diff against the baseline, write sorted | `fingerprint(match, id)`; `classify(violations, baseline)` → `{new, baselined, resolved}` |
| `checker` | Compile all invariants, scan once, compute targets, holding, status and result | `runCheck({root, ids?, files?})` → `CheckResult` (the JSON shape below) |
| `cli` | commander wiring, text and `--json` output, exit codes | `init`, `check`, `status`, `compile` |
| `sarif` | `CheckResult` → SARIF 2.1.0 | `toSarif(result)` |
| `action` | GitHub event → check → review, summary comment, SARIF, job summary | `run(env)` |

**Invariant file** (`.invariant/invariants/<id>.yml`). There is exactly one params block, and its key is the kind:

```yaml
id: admin-guard                 # ^[a-z0-9][a-z0-9-]{2,63}$; equals the file name without .yml
kind: guard                     # guard | flow | order | forbidden
language: js                    # js (covers JS and TS) | python
description: Admin endpoints must check the admin role.
scope: ["src/routes/admin.js"]  # globs relative to the repo root; config.exclude also applies
severity: block                 # block | warn; default block
owner: "@acme/security"         # optional
guard:     { framework: express, guard: requireAdmin }  # framework: express|fastify|nextjs|django|fastapi
flow:      { sources: [email], sinks: [log] }           # sources: field names; sinks: catalog ids
order:     { first: verifySignature, then: JSON.parse }
forbidden: { call: child_process.exec }
```

Names (`guard`, `first`, `then`, `call`) must match `^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$`. Field names in `sources` must match `^[A-Za-z_][A-Za-z0-9_]*$`. These are trust boundaries: an invariant file comes from a PR, and the compiler puts these names into Opengrep patterns.

**Targets and violations for each kind.** Each compiled invariant is two rules. The target rule matches every place where the invariant applies. The violation rule matches the targets where the invariant does not hold. `targets` is the count of target matches, and `holding` is `targets` minus the violations. The reported line is the first line of the violating target.

| Kind | Target | Violation | Reported line |
|---|---|---|---|
| Guard | A route handler of the framework in a scope file | A handler with no guard visible in the same file | The route registration call, or the first decorator, or the `def`/`export function` line |
| Flow | A call to a catalog sink in scope | A sink call that receives data from `<x>.<field>` or `<x>["<field>"]` for a field in `sources` (Opengrep taint mode) | The sink call |
| Order | A function in scope that calls `then` | A `then` call with no earlier `first` call in the same function | The `then` call |
| Forbidden | A file of the invariant's language in scope | A call to `call` (the dotted form, and the imported-name form) | The call |

A guard counts as applied for each framework in these cases:
- **express**: the guard is a middleware argument of `$R.<method>(path, ..., handler)`, or the file calls `$R.use(guard)` or `$R.use(path, guard)`, or the handler body calls the guard.
- **fastify**: the guard appears in the `preHandler` or `onRequest` route option, or the file calls `addHook("preHandler" | "onRequest", guard)`, or the handler body calls the guard.
- **nextjs**: the target is an exported `GET`/`POST`/`PUT`/`PATCH`/`DELETE` function in a `route.ts` or `route.js` file, and the body calls the guard.
- **django**: the target is a function whose first parameter is `request`. The function has `@guard` or `@guard(...)`, or its body calls the guard.
- **fastapi**: the target is a function decorated with `@$R.<method>(...)`. A parameter is annotated `Annotated[..., Depends(guard), ...]` or with an alias of that in the same file, or defaults to `Depends(guard)`, or the decorator or the file's `APIRouter(...)` has `dependencies=[..., Depends(guard), ...]`. A call in the body does not count.

**Flow sink catalog** (`log`, `http-response`, `analytics`, `error-report`):
- **js**: `console.*`, `logger.*` and `log.*` for log/info/warn/error/debug; `res.json`, `res.send`, `reply.send`, `Response.json` and `NextResponse.json`; `analytics.track`, `posthog.capture` and `mixpanel.track`; `Sentry.captureException`, `captureMessage`, `setUser` and `setContext`.
- **python**: `logging.*`, `logger.*` and `print`; `JsonResponse`, `HttpResponse` and `JSONResponse`; `analytics.track` and `posthog.capture`; `sentry_sdk.capture_exception`, `capture_message`, `set_user` and `set_context`.

**Check result** (the JSON output of `check`; `status` uses the same `invariants` entries with a `baseline` list added):

```json
{
  "scan": "full",
  "result": "fail",
  "invariants": [{ "id": "admin-guard", "kind": "guard", "severity": "block", "status": "violated", "targets": 4, "holding": 3, "description": "..." }],
  "violations": [{ "invariant": "admin-guard", "file": "src/routes/admin.js", "line": 22, "fingerprint": "sha256:…", "severity": "block", "baselined": false }],
  "resolved_baseline": [{ "invariant": "admin-guard", "file": "src/routes/admin.js", "fingerprint": "sha256:…" }]
}
```

`status` is `ok`, `violated` or `stale`. `result` is `fail` when there is a violation with `baselined: false` and `severity: block`, or a stale invariant in a full scan. Exit codes: 0 for pass, 1 for fail, 2 for an error (an invalid file, a failure of Opengrep, a network error, a checksum mismatch). Each error message goes to stderr, with its context, and never contains a secret.

**Fingerprint**: `sha256:` + the hex SHA-256 of `invariant id \0 file \0 normalized matched text \0 n`. The normalized text has each run of whitespace collapsed to one space and is trimmed. `n` is the position of this match among identical `(id, file, text)` matches, in file order. Line numbers are not part of the fingerprint.

**Baseline file**: `{"version":1,"entries":[{invariant, file, line, fingerprint}]}`, sorted, with 2-space indent and a final newline, so diffs are stable. `--update-baseline <ids...>` replaces the entries of those ids with their current violations and keeps all other entries.

**config.yml** (written by `init`):

```yaml
version: 1
exclude: ["node_modules/**", "dist/**", "build/**", ".venv/**", "venv/**", ".next/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5, api_key_env: ANTHROPIC_API_KEY }
```

M1 reads `exclude` and only validates the shape of `llm`.

**Engine.** The engine pins one Opengrep release (the latest at implementation time) as a constant, with the SHA-256 of the binary for linux-x64, linux-arm64, darwin-x64 and darwin-arm64. It downloads the binary over HTTPS from the GitHub release, to `$XDG_CACHE_HOME/invariant/opengrep-<version>` (default `~/.cache/...`). It verifies the hash on download and on each start. It runs Opengrep with an argv array and `--json`, and turns off any telemetry that the release has. A non-zero exit or unparseable output from Opengrep is an error, and the message contains Opengrep's stderr.

**Action.** Inputs: `mode` (`check`, default; M2 adds `mine`) and `github-token` (default `${{ github.token }}`). Required permissions: `contents: read`, `pull-requests: write`, `security-events: write`. On `pull_request`:
1. The Action runs the full check.
2. It reads the PR files (`GET /pulls/{n}/files`) to find the lines that the diff adds.
3. It posts one review with an inline comment for each new violation on such a line. It skips a fingerprint that already has a comment, which it finds by the marker `<!-- invariant:fp=<fingerprint> -->`.
4. It creates or updates one issue comment that starts with `<!-- invariant:summary -->`. The comment holds the result table, the new violations outside the diff and the stale invariants.
5. It uploads SARIF to `POST /repos/{o}/{r}/code-scanning/sarifs` (gzip and base64, with `commit_sha` and `ref`).
6. It writes the job summary.
7. It fails the job when `result` is `fail`.

On `push`, the Action runs steps 1, 5, 6 and 7. All GitHub calls use `@actions/github` with the base URL from `GITHUB_API_URL`.

## Testing decisions
- **Seam 1, the CLI**: `acceptance/m1-enforce.mjs` runs the built CLI on temporary git copies of the fixtures and asserts the JSON output, the exit codes and the files in `.invariant/`. It covers C1–C14.
- **Seam 2, the Action**: the same script runs `dist/action.js` with a fixture event file, `GITHUB_API_URL` pointing to the fake GitHub server in `test/harness/`, and a temporary `GITHUB_STEP_SUMMARY`. It asserts the requests that the fake recorded. It covers C15–C19.
- **Live**: with `INVARIANT_LIVE=1` and an authenticated `gh`, the script pushes a branch to `Volkiaa/invariant-sandbox`, opens the PR and asserts C20 through the real API.
- Unit tests (vitest) next to each module test its external behavior. Each compiler test runs the real Opengrep on the fixture files and on small inline samples, one sample for each guard pattern listed above. Tests never mock Opengrep.
- **Missing feedback loop**: the repo has no package, build, CLI or harness yet. The first ticket is the prefactoring ticket. It builds the package skeleton, `pnpm build`/`lint`/`typecheck`/`test`, the commander CLI that has `--json` and the exit-code convention, and the repo's CI workflow. The harness under `test/harness/` (fixture copy, fake GitHub, fake LLM) is already written with the acceptance scripts.

## Out of scope
- Cross-file guards. An express guard that `app.js` mounts on a router defined in another file does not count as applied. The user puts the guard in the router file or uses a `forbidden` or `order` invariant.
- Mining, candidates and `review` (M2). The MCP server, `export-agents` and `check --changed` (M3).
- Languages and frameworks other than the 5 listed. Git hosts other than GitHub.
- Windows binaries of Opengrep.
- Any LLM call.
