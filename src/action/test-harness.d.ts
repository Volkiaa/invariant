declare module "*test/harness/fake-github.mjs" {
  export interface FakeGitHub {
    url: string;
    state: { requests: { method: string; path: string }[] };
    close(): Promise<void>;
  }

  export function startFakeGitHub(options?: { openPulls?: unknown[] }): Promise<FakeGitHub>;
}
