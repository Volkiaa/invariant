import { describe, expect, it } from "vitest";
import type { MiningReport } from "../types";
import { checkMinedHead, findMiningPull, pullRequestBody } from "./mine";

const report: MiningReport = {
  prompt_version: 1,
  candidates: [
    {
      id: "admin-guard",
      kind: "guard",
      targets: 4,
      holding: 3,
      outliers: [{ file: "src/routes/admin.js", line: 22 }],
    },
    { id: "no-email-in-logs", kind: "flow", targets: 2, holding: 2, outliers: [] },
  ],
  dropped: [],
  skipped_rejected: 0,
  skipped_existing: 0,
};

describe("pullRequestBody", () => {
  it("lists each candidate with its kind, support and outliers", () => {
    const body = pullRequestBody(report, "invariant/mine-20260101");
    expect(body).toContain("| `admin-guard` | guard | 3/4 | `src/routes/admin.js:22` |");
    expect(body).toContain("| `no-email-in-logs` | flow | 2/2 | none |");
  });

  it("says how to reject a candidate on the branch", () => {
    const body = pullRequestBody(report, "invariant/mine-20260101");
    expect(body).toContain(
      "check out the branch `invariant/mine-20260101` and run `invariant review --reject <id>`, then push",
    );
  });
});

describe("findMiningPull", () => {
  it("finds the open mining pull request of the repository", () => {
    const pulls = [
      { number: 1, head: { ref: "feature", repo: { full_name: "acme/app" } } },
      { number: 2, head: { ref: "invariant/mine-20261201", repo: { full_name: "acme/app" } } },
    ];
    expect(findMiningPull(pulls, "acme/app")).toEqual({ number: 2, ref: "invariant/mine-20261201" });
  });

  it("ignores a fork branch with the mining prefix", () => {
    const pulls = [
      { number: 3, head: { ref: "invariant/mine-20261201", repo: { full_name: "mallory/app" } } },
      { number: 4, head: { ref: "invariant/mine-20261202", repo: null } },
    ];
    expect(findMiningPull(pulls, "acme/app")).toBeUndefined();
  });
});

describe("checkMinedHead", () => {
  it("fails when the default branch moved after the checkout", () => {
    expect(() => checkMinedHead("b".repeat(40), "a".repeat(40), "main")).toThrow(
      `main moved to ${"b".repeat(40)} after the checkout of ${"a".repeat(40)}`,
    );
  });

  it("accepts the checked-out head", () => {
    expect(() => checkMinedHead("a".repeat(40), "a".repeat(40), "main")).not.toThrow();
  });
});
