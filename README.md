# Invariant

Invariant mines your repository's own security invariants, enforces them on every pull request with deterministic Opengrep rules, and gives them to your coding agents as context.

Status: under development. See `docs/milestones/` for the specs of v0.1 (Enforce), v0.2 (Mine) and v0.3 (Agent context).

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
