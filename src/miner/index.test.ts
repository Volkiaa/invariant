import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { recordedCandidates, startFakeLlm } from "../../test/harness/fake-llm.mjs";
import { InvariantError } from "../errors";
import { candidateKey } from "../review/key";
import type { Candidate, Invariant, MiningReport } from "../types";
import { KINDS, SINK_CATALOG_IDS } from "../types";
import { mine, mineRequest } from "./index";
import { expectedFixture, minableExpress } from "./testing";

type Llm = Awaited<ReturnType<typeof startFakeLlm>>;

interface SentRequest {
  temperature: number;
  messages: { role: string; content: string }[];
}

const roots: string[] = [];

beforeEach(() => {
  process.env.FAKE_LLM_KEY = "fake-key";
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete process.env.FAKE_LLM_KEY;
});

async function withLlm(responses: string[], run: (llm: Llm) => Promise<void>): Promise<void> {
  const llm = await startFakeLlm(responses);
  try {
    await run(llm);
  } finally {
    await llm.close();
  }
}

function tempRoot(llm: Llm): string {
  const root = minableExpress(llm.url);
  roots.push(root);
  return root;
}

function requestAt(llm: Llm, index: number): SentRequest {
  const request = (llm.state.requests as SentRequest[])[index];
  if (request === undefined) throw new Error(`the fake LLM received no request ${index + 1}`);
  return request;
}

function candidateFile(root: string, id: string): string {
  return join(root, ".invariant", "candidates", `${id}.yml`);
}

function candidateIds(root: string): string[] {
  return existsSync(join(root, ".invariant", "candidates"))
    ? readdirSync(join(root, ".invariant", "candidates")).sort()
    : [];
}

function droppedReasons(report: MiningReport): Record<string, string> {
  return Object.fromEntries(report.dropped.map((dropped) => [dropped.id, dropped.reason]));
}

function withoutRationale(candidate: Candidate): Omit<Candidate, "rationale"> {
  const { rationale, ...body } = candidate;
  return body;
}

describe("mine", () => {
  it("writes one candidate file per measured candidate and reports its support and outliers", async () => {
    const expected = expectedFixture("express-app");
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);

      const report = await mine({ root });

      expect(candidateIds(root)).toEqual([
        "admin-guard.yml",
        "no-dangerous-call.yml",
        "no-email-in-logs.yml",
        "webhook-verified-first.yml",
      ]);
      for (const candidate of recording("express-app").good) {
        expect(parseYaml(readFileSync(candidateFile(root, candidate.id), "utf8"))).toEqual(withoutRationale(candidate));
      }
      expect(report.prompt_version).toBe(3);
      expect(report.candidates.map((candidate) => candidate.id).sort()).toEqual(
        expected.invariants.map((entry) => entry.invariant.id).sort(),
      );
      for (const entry of expected.invariants) {
        const mined = report.candidates.find((candidate) => candidate.id === entry.invariant.id);
        expect({ targets: mined?.targets, holding: mined?.holding }).toEqual({
          targets: entry.expect.targets,
          holding: entry.expect.holding,
        });
      }
      expect(report.candidates.find((candidate) => candidate.id === "admin-guard")).toEqual({
        id: "admin-guard",
        kind: "guard",
        targets: 4,
        holding: 3,
        outliers: [{ file: "src/routes/admin.js", line: 21 }],
      });
    });
  });

  it("drops a stale, a low-support and an invalid candidate with a reason and writes no file for them", async () => {
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);

      const report = await mine({ root });

      expect(droppedReasons(report)).toEqual({
        "bad-name": "invalid",
        "ghost-forbidden": "stale",
        "superuser-guard": "low-support",
      });
      for (const id of ["bad-name", "ghost-forbidden", "superuser-guard"]) {
        expect(existsSync(candidateFile(root, id))).toBe(false);
      }
    });
  });

  it("drops a candidate with 1 target and keeps one with exactly 2", async () => {
    const candidates = ["one-file", "two-files", "no-file"].map((id) => ({
      id,
      kind: "forbidden",
      language: "js",
      description: "Nothing calls eval.",
      scope:
        id === "one-file"
          ? ["src/routes/one.js"]
          : id === "two-files"
            ? ["src/routes/one.js", "src/routes/two.js"]
            : ["src/routes/missing/**"],
      forbidden: { call: "eval" },
      rationale: "Observed in the code.",
    }));
    await withLlm([JSON.stringify({ candidates })], async (llm) => {
      const root = tempRoot(llm);
      for (const file of ["one.js", "two.js"]) {
        writeFileSync(join(root, "src", "routes", file), `export const value = "${file}";\n`);
      }

      const report = await mine({ root });

      expect(report.dropped).toEqual([
        { id: "no-file", reason: "stale", detail: "no target in src/routes/missing/**" },
        { id: "one-file", reason: "few-targets", detail: "1 target, at least 2 needed" },
      ]);
      expect(report.candidates).toEqual([{ id: "two-files", kind: "forbidden", targets: 2, holding: 2, outliers: [] }]);
      expect(candidateIds(root)).toEqual(["two-files.yml"]);
    });
  });

  it("drops a guard candidate with an empty methods list and keeps the others", async () => {
    const response = JSON.parse(recordedCandidates(expectedFixture("express-app")).content);
    response.candidates.push({
      id: "empty-methods-auth",
      kind: "guard",
      language: "js",
      description: "Writes must check the admin role.",
      scope: ["**/*.js"],
      guard: { framework: "express", guard: "requireAdmin", methods: [] },
      rationale: "The write routes check the admin role.",
    });

    await withLlm([JSON.stringify(response)], async (llm) => {
      const report = await mine({ root: tempRoot(llm) });

      expect(report.candidates.length).toBeGreaterThan(0);
      expect(report.dropped).toContainEqual(expect.objectContaining({ id: "empty-methods-auth", reason: "invalid" }));
    });
  });

  it("drops a django candidate with methods as invalid", async () => {
    const response = JSON.stringify({
      candidates: [
        {
          id: "django-write-auth",
          kind: "guard",
          language: "python",
          description: "Admin writes must check the admin role.",
          scope: ["**/*.py"],
          guard: { framework: "django", guard: "require_admin", methods: ["POST"] },
          rationale: "The write views check the admin role.",
        },
      ],
    });

    await withLlm([response], async (llm) => {
      const root = tempRoot(llm);

      const report = await mine({ root });

      expect(report.candidates).toEqual([]);
      expect(report.dropped).toEqual([
        {
          id: "django-write-auth",
          reason: "invalid",
          detail: expect.stringContaining("is not supported for django"),
        },
      ]);
      expect(existsSync(candidateFile(root, "django-write-auth"))).toBe(false);
    });
  });

  it("skips a rejected id and a candidate whose key an existing invariant already holds", async () => {
    const expected = expectedFixture("express-app");
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);
      const forbidden = invariantOf(expected, "no-dangerous-call");
      writeFileSync(
        join(root, ".invariant", "rejected.yml"),
        JSON.stringify([
          { id: forbidden.id, kind: forbidden.kind, key: candidateKey(forbidden), rejected_at: "2026-12-09T00:00:00Z" },
        ]),
      );
      const guard = invariantOf(expected, "admin-guard");
      writeFileSync(
        join(root, ".invariant", "invariants", "admin-guard-legacy.yml"),
        JSON.stringify({ ...guard, id: "admin-guard-legacy" }),
      );

      const report = await mine({ root });

      expect(report.candidates.map((candidate) => candidate.id).sort()).toEqual([
        "no-email-in-logs",
        "webhook-verified-first",
      ]);
      expect([report.skipped_rejected, report.skipped_existing]).toEqual([1, 1]);
      expect(candidateIds(root)).toEqual(["no-email-in-logs.yml", "webhook-verified-first.yml"]);
    });
  });

  it("sends the redacted fact index at temperature 0 and no file that is not a fact", async () => {
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);

      await mine({ root });

      const request = requestAt(llm, 0);
      const text = request.messages.map((message) => message.content).join("\n");
      expect(request.temperature).toBe(0);
      expect(text).toContain("/admin/export");
      expect(text).toContain("[REDACTED:aws-access-key]");
      expect(text).not.toContain("AKIAIOSFODNN7EXAMPLE");
      expect(text).not.toContain("INVARIANT_SENTINEL_NOT_A_FACT");
      expect(text).not.toContain("INVARIANT_DEEP_LINE");
    });
  });

  it("redacts a password assignment in a sink snippet", async () => {
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);
      writeFileSync(
        join(root, "src", "routes", "leak.js"),
        'import { logger } from "../lib/logger.js";\nconst password = "example-sensitive-value"; logger.info("ready");\n',
      );

      await mine({ root });

      const text = requestAt(llm, 0)
        .messages.map((message) => message.content)
        .join("\n");
      expect(text).toContain("logger.info");
      expect(text).not.toContain("example-sensitive-value");
    });
  });

  it("refuses to write a candidate through a symlink", async () => {
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);
      const outside = join(root, "outside.txt");
      writeFileSync(outside, "keep\n");
      const target = candidateFile(root, recording("express-app").good[0].id);
      mkdirSync(join(root, ".invariant", "candidates"), { recursive: true });
      symlinkSync(outside, target);

      await expect(mine({ root })).rejects.toThrow("is a symlink");
      expect(readFileSync(outside, "utf8")).toBe("keep\n");
    });
  });

  it("rejects a response with two candidates of the same id", async () => {
    const recorded = recording("express-app");
    const [first] = recorded.good;
    const duplicated = JSON.stringify({ candidates: [first, first] });
    await withLlm([duplicated], async (llm) => {
      const root = tempRoot(llm);

      await expect(mine({ root })).rejects.toThrow("candidate ids must be unique");
      expect(candidateIds(root)).toEqual([]);
    });
  });

  it("retries once with the invalid response and the validation error, then succeeds", async () => {
    const recorded = recording("express-app");
    await withLlm(["not json at all", recorded.content], async (llm) => {
      const root = tempRoot(llm);

      const report = await mine({ root });

      expect(llm.state.requests).toHaveLength(2);
      const first = requestAt(llm, 0);
      const second = requestAt(llm, 1);
      expect(second.messages.slice(0, first.messages.length)).toEqual(first.messages);
      expect(second.messages[first.messages.length]).toEqual({ role: "assistant", content: "not json at all" });
      const last = second.messages.at(-1);
      expect(last?.role).toBe("user");
      expect(last?.content.startsWith("Your response was invalid:")).toBe(true);
      expect(report.candidates).toHaveLength(4);
    });
  });

  it("fails with the raw response after one retry and writes no candidate", async () => {
    await withLlm(["not json at all"], async (llm) => {
      const root = tempRoot(llm);

      const thrown = await mine({ root }).then(
        () => new Error("mine did not fail"),
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(InvariantError);
      expect(String(thrown)).toContain("not json at all");
      expect(llm.state.requests).toHaveLength(2);
      expect(candidateIds(root)).toEqual([]);
    });
  });

  it("names the empty API key env var and sends nothing", async () => {
    await withLlm([recording("express-app").content], async (llm) => {
      const root = tempRoot(llm);
      process.env.FAKE_LLM_KEY = "";

      const thrown = await mine({ root }).then(
        () => new Error("mine did not fail"),
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(InvariantError);
      expect(String(thrown)).toContain("FAKE_LLM_KEY");
      expect(llm.state.requests).toHaveLength(0);
    });
  });
});

describe("mineRequest", () => {
  it("holds the kinds, their params, the sink catalog and the response schema", async () => {
    const root = mkdtempSync(join(tmpdir(), "invariant-miner-"));
    roots.push(root);
    const url = "http://127.0.0.1:1/v1";

    const request = await mineRequest(minableExpress(url));

    for (const sink of SINK_CATALOG_IDS) expect(request.system).toContain(sink);
    for (const kind of KINDS) expect(request.system).toContain(`${kind} params:`);
    expect(request.system).toContain('"candidates"');
    expect(request.system).toContain('"rationale"');
    expect(request.system).not.toContain('"severity"');
    expect(request.temperature).toBe(0);
    expect(request.model).toBe("fake-model");
    expect(request.provider).toBe("openai-compatible");
    expect(request.messages.map((message) => message.role)).toEqual(["user"]);
  });
});

function invariantOf(expected: ReturnType<typeof expectedFixture>, id: string): Invariant {
  const entry = expected.invariants.find((candidate) => candidate.invariant.id === id);
  if (entry === undefined) throw new Error(`fixtures/express-app/expected.json has no ${id}`);
  return entry.invariant;
}

function recording(name: string): ReturnType<typeof recordedCandidates> {
  return recordedCandidates(expectedFixture(name));
}
