# M3 Agent context

**Status:** TODO

## Announcement
Invariant 0.3 gives your coding agents your security invariants before they write code. `invariant mcp` starts an MCP server with two tools. `invariants_for_files` tells the agent which invariants apply to the files it edits, and why. `check_files` checks those files in seconds. For agents without MCP, `invariant export-agents` writes the invariants into `AGENTS.md` or `CLAUDE.md`. `invariant check --changed` checks only your uncommitted changes, which makes it fast enough for a pre-commit hook. CI still scans the full repository.

## Problem
A coding agent writes code without knowing the repository's invariants. It learns about them only when CI fails, after it has done the work. A full scan before each commit is too slow for an agent loop.

## Solution
The invariants become context for the agent before it writes, and a fast partial check is available while it works. The full scan in CI stays the authority, so a partial check never hides a violation from CI.

## Scenarios
Each scenario runs on a temporary git copy of `express-app` that has `init` and the 4 invariants of its `expected.json`, all baselined, committed.

**S1 - Agent asks before it edits.** An MCP client spawns `invariant mcp` and calls `invariants_for_files` with `["src/routes/admin.js"]`. It gets the 4 invariants whose scope matches that file, with their descriptions. For `src/lib/report.js` it gets only `no-dangerous-call`.

**S2 - Agent checks its edit.** The agent adds an admin route without the guard and calls `check_files` with `["src/routes/admin.js"]`. It gets one new violation of `admin-guard` and the label `"scan": "partial"`.

**S3 - Agents without MCP.** The user runs `invariant export-agents`. `AGENTS.md` gets a section between markers that lists the 4 invariants and tells the agent to run `invariant check --changed`. A second run changes nothing.

**S4 - Pre-commit.** The user edits `src/routes/admin.js` to add an unguarded route and runs `invariant check --changed`. It fails on the new route only and says that the scan is partial.

## Acceptance criteria
- **C1** - An MCP client (the official SDK, stdio transport) that spawns `invariant mcp` in the repo lists exactly two tools: `invariants_for_files` and `check_files`. Each tool has a JSON input schema with a required `paths` array of strings.
- **C2** - `invariants_for_files({paths: ["src/routes/admin.js"]})` returns exactly the invariants whose scope matches that path, after `exclude`: for `express-app` these are `admin-guard`, `no-email-in-logs`, `webhook-verified-first` and `no-dangerous-call`, because their scopes (`src/routes/admin.js`, `src/routes/**`, `src/routes/**`, `src/**`) all match it. `invariants_for_files({paths: ["src/lib/report.js"]})` returns only `no-dangerous-call`. Each entry has `id`, `kind`, `severity`, `description`, `scope` and `paths` (the given paths that it applies to).
- **C3** - After the S2 edit, `check_files({paths: ["src/routes/admin.js"]})` returns the M1 check JSON with `"scan": "partial"` and `result` `"fail"`, and with exactly one violation with `"baselined": false`, on the new route. It contains no violation from another file. It does not report stale invariants.
- **C4** - A path outside the repo root (`../outside.js`, `/etc/passwd`, or a symlink in the repo that points outside it) makes either tool return an MCP error result that names the path. No file outside the repo is read.
- **C5** - `export-agents` creates `AGENTS.md` when it is absent. It writes a section between `<!-- invariant:start -->` and `<!-- invariant:end -->` with, for each invariant, its id, kind, severity, scope and description, and the instruction to run `invariant check --changed` before a commit. A second run leaves the file byte-identical. Text outside the markers is kept. `--target CLAUDE.md` writes to `CLAUDE.md` instead.
- **C6** - `check --changed --json` scans the files that differ from `HEAD` (staged, unstaged and untracked, minus `exclude`). After the S4 edit, it returns `"scan": "partial"`, exactly one new violation on the new route, `result` `"fail"` and exit code 1. It prints a line to stderr that says the scan is partial and that CI scans the full repo.
- **C7** - `check --changed --json` with no change returns `"scan": "partial"`, an empty `violations` list and `result` `"pass"`, and exits 0.
- **C8** - A partial scan never reports a stale invariant, and never makes `result` `"fail"` for staleness. `check` with no flag still reports staleness (M1 C10).
- **C9** - The README documents `mcp` (with a client configuration example for Claude Code), `export-agents`, `check --changed` and a pre-commit hook example.
- **C10** - `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0, and `dist/` is current (M1 C21).

## Implementation decisions
- `checker.runCheck` takes an optional `files` list. When the list is given, the engine scans only those files, `scan` is `partial` and the stale computation is skipped. `targets` and `holding` are then counts over the given files only.
- The `mcp` module uses `@modelcontextprotocol/sdk` over stdio. It resolves each path with `realpath` against the repo root, and it refuses a path that is outside the root before any read. Tool results are the JSON text of the result object. The module depends on `schema` and `checker` only, never on `llm` (the `no-llm-in-enforcement` check).
- `export-agents` renders the invariants in a fixed order (by id), with no timestamp, so its output is deterministic. A file with a start marker and no end marker is an error (exit 2), and the file is not changed.
- `check --changed` gets the file list from `git status --porcelain=v1 -z --untracked-files=all`, through an argv array. Deleted files are not scanned.

## Testing decisions
- **Seam 1, the MCP server**: `acceptance/m3-agent-context.mjs` spawns `node dist/cli.js mcp` with the SDK client from the project's dependencies and calls the tools. It covers C1–C4.
- **Seam 2, the CLI**: the same script runs `export-agents` and `check --changed` on fixture copies. It covers C5–C8.
- There is no live layer. M3 calls no external service.

## Out of scope
- MCP over HTTP or SSE, and MCP tools other than the two listed.
- Editor plugins, and installers for the git hook.
- A check that `AGENTS.md` is current in CI.
