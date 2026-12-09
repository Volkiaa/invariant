import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "./main";

function captureStderr() {
  const chunks: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  });
  return chunks;
}

describe("main", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exits 2 on an unknown command", async () => {
    captureStderr();
    expect(await main(["node", "invariant", "no-such-command"])).toBe(2);
  });

  it("exits 2 and prints the message to stderr when a command throws an InvariantError", async () => {
    const stderr = captureStderr();
    expect(await main(["node", "invariant", "compile", "admin-guard"])).toBe(2);
    expect(stderr.join("")).toMatch(/^invariant: .+\n$/);
  });
});
