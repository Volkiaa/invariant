import { describe, expect, it } from "vitest";
import { addedLines } from "./patch";

describe("addedLines", () => {
  it("numbers the added lines of every hunk on the new side", () => {
    const patch = [
      "@@ -10,4 +10,6 @@ function a() {",
      " context one",
      "+added at 11",
      "+added at 12",
      " context two",
      "@@ -30,3 +32,4 @@ function b() {",
      " context three",
      "-removed",
      "+added at 33",
      " context four",
      "\\ No newline at end of file",
    ].join("\n");
    expect([...addedLines(patch)]).toEqual([11, 12, 33]);
  });
});
