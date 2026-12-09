# Agent instructions

- Read `GLOSSARY.md` and `docs/adr/` before you work. Use the glossary terms exactly.
- Respect the checks under `.agents/checks/` whose scope matches the files you change.

## Development
- Commands: `make check` (lint, typecheck, test), `make fix` (format and fix lint), `pnpm build` (writes `dist/`).
- Run `pnpm build` before you finish. `dist/` is committed, and CI fails when it is not current.
- The contracts between modules are in `src/types.ts` and `src/errors.ts`. Do not change them, `package.json` or `pnpm-lock.yaml`. Put a type that only your module uses in your module. If you need a contract change, say so in your report.
- Do not edit `acceptance/`, `test/harness/` or `fixtures/`. Read them: they show what the code must do.
- Write tests next to the module, as `src/<module>/<name>.test.ts`. A test that needs Opengrep calls the real engine; never mock Opengrep.
- Imports have no file extension (`import { scan } from "../engine"`).
- A command fails with `InvariantError` (exit 2) or `InvariantFileError` from `src/errors.ts`. Never catch an error to hide it.
