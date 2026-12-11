import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 600_000,
    // No test may read the real home directory: a fresh empty XDG_CONFIG_HOME holds no user config.
    env: { XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "invariant-test-user-config-")) },
  },
});
