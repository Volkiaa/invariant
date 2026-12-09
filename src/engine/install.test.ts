import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { ensureOpengrep, opengrepAsset } from "./index";

describe("ensureOpengrep", () => {
  it("installs the pinned binary at the cache path with mode 0755", async () => {
    const binary = await ensureOpengrep();
    const hash = createHash("sha256");
    await pipeline(createReadStream(binary), hash);

    expect(binary.endsWith("/invariant/opengrep-2.1.0")).toBe(true);
    expect((await stat(binary)).mode & 0o777).toBe(0o755);
    expect(hash.digest("hex")).toBe(opengrepAsset(process.platform, process.arch).sha256);
  });
});
