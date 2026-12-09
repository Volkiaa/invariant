declare module "*test/harness/fake-llm.mjs" {
  import type { Candidate } from "../types";
  import type { ExpectedFixture } from "./testing";

  export function recordedCandidates(expected: ExpectedFixture): { good: Candidate[]; content: string };
}
