declare module "*test/harness/fake-llm.mjs" {
  export interface FakeLlm {
    url: string;
    state: { requests: unknown[] };
    close(): Promise<void>;
  }

  export function startFakeLlm(responses: string[]): Promise<FakeLlm>;
}
