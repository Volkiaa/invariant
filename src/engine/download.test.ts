import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

async function failedInstall(
  response: Response,
): Promise<{ error: unknown; errorType: new (message: string) => Error; cacheDir: string }> {
  const cache = await mkdtemp(join(tmpdir(), "invariant-download-"));
  vi.stubEnv("XDG_CACHE_HOME", cache);
  vi.stubGlobal("fetch", async () => response);
  vi.resetModules();
  const { ensureOpengrep } = await import("./index");
  // resetModules gives the fresh engine graph its own InvariantError class.
  const { InvariantError } = await import("../errors");
  let error: unknown;
  try {
    await ensureOpengrep();
  } catch (caught) {
    error = caught;
  }
  return { error, errorType: InvariantError, cacheDir: join(cache, "invariant") };
}

describe("ensureOpengrep download", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("leaves no file when the downloaded binary does not match the pinned checksum", async () => {
    const { error, errorType, cacheDir } = await failedInstall(new Response("not opengrep"));

    expect(error).toBeInstanceOf(errorType);
    expect((error as Error).message).toContain("checksum mismatch");
    expect(await readdir(cacheDir)).toEqual([]);
  });

  it("leaves no file when the download fails", async () => {
    const { error, errorType, cacheDir } = await failedInstall(new Response("boom", { status: 500 }));

    expect(error).toBeInstanceOf(errorType);
    expect((error as Error).message).toContain("HTTP 500");
    expect(await readdir(cacheDir)).toEqual([]);
  });

  it("downloads again after a failed first install", async () => {
    const cache = await mkdtemp(join(tmpdir(), "invariant-download-"));
    vi.stubEnv("XDG_CACHE_HOME", cache);
    const fetchMock = vi.fn(async () => new Response("boom", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { ensureOpengrep } = await import("./index");

    await expect(ensureOpengrep()).rejects.toThrow("HTTP 503");
    await expect(ensureOpengrep()).rejects.toThrow("HTTP 503");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
