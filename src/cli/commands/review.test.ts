import { afterEach, describe, expect, it } from "vitest";
import { InvariantError } from "../../errors";
import { runReviewCommand } from "./review";

function setTerminal(value: boolean): void {
  Object.defineProperty(process.stdin, "isTTY", { value, configurable: true });
  Object.defineProperty(process.stdout, "isTTY", { value, configurable: true });
}

afterEach(() => {
  setTerminal(false);
});

describe("runReviewCommand", () => {
  it("fails without a flag and without a terminal, naming the flags to use", async () => {
    setTerminal(false);

    const error = await runReviewCommand(process.cwd(), {}).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(InvariantError);
    expect((error as InvariantError).message).toContain("--accept");
    expect((error as InvariantError).message).toContain("--reject");
    expect((error as InvariantError).message).toContain("--accept-all");
  });

  it("refuses more than one flag", async () => {
    await expect(runReviewCommand(process.cwd(), { accept: "a-rule", reject: "b-rule" })).rejects.toThrow(
      InvariantError,
    );
  });
});
