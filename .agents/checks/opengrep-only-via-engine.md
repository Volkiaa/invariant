# Only the engine module runs Opengrep
Scope: src/**
Only files under `src/engine/` spawn the Opengrep binary or know its path, flags or output format. Other modules call the engine API. Violation: `src/extractors/express/index.ts` calls `execFile("opengrep", [...])`.
