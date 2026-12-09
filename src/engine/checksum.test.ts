import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvariantError } from "../errors";
import { ensureOpengrep } from "./index";

describe("ensureOpengrep with a tampered cache", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses a cached binary whose checksum does not match", async () => {
    const cache = await mkdtemp(join(tmpdir(), "invariant-engine-"));
    const binary = join(cache, "invariant", "opengrep-2.1.0");
    await mkdir(join(cache, "invariant"));
    await writeFile(binary, "not the pinned binary", { mode: 0o755 });
    vi.stubEnv("XDG_CACHE_HOME", cache);

    let error: unknown;
    try {
      await ensureOpengrep();
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(InvariantError);
    expect((error as Error).message).toContain(`checksum mismatch for ${binary}`);
  });
});
