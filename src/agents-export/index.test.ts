import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvariantError } from "../errors";
import { invariantToYaml } from "../schema";
import type { Invariant } from "../types";
import { applySection, END_MARKER, exportAgents, renderSection, START_MARKER } from "./index";

const FIXTURE = new URL("../../fixtures/express-app/", import.meta.url);
const expected: { invariants: { invariant: Invariant }[] } = JSON.parse(
  readFileSync(new URL("expected.json", FIXTURE), "utf8"),
);
const EXPRESS_IDS = ["admin-guard", "no-dangerous-call", "no-email-in-logs", "webhook-verified-first"];

const CONFIG_YML = `version: 1
exclude: ["node_modules/**", "dist/**"]
llm: { provider: anthropic, model: claude-sonnet-5-5 }
`;

const SECTION = `${START_MARKER}\n## Security invariants\n\nnew body\n${END_MARKER}`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function project(invariants: Invariant[]): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-agents-"));
  roots.push(root);
  const dir = join(root, ".invariant");
  mkdirSync(join(dir, "invariants"), { recursive: true });
  writeFileSync(join(dir, "config.yml"), CONFIG_YML);
  writeFileSync(join(dir, "baseline.json"), '{"version":1,"entries":[]}\n');
  writeFileSync(join(dir, "rejected.yml"), "[]\n");
  for (const invariant of invariants) {
    writeFileSync(join(dir, "invariants", `${invariant.id}.yml`), invariantToYaml(invariant));
  }
  return root;
}

const forbidden: Invariant = {
  id: "no-dangerous-call",
  kind: "forbidden",
  language: "js",
  description: "child_process.exec must not be used.",
  scope: ["src/**"],
  severity: "warn",
  forbidden: { call: "child_process.exec" },
};

const guard: Invariant = {
  id: "admin-guard",
  kind: "guard",
  language: "js",
  description: "Admin endpoints must check the admin role.",
  scope: ["src/routes/admin.js", "src/api/**"],
  severity: "block",
  guard: { framework: "express", guard: "requireAdmin" },
};

describe("renderSection", () => {
  it("writes the sorted invariants with their id, kind, severity, scope and description between the markers", () => {
    expect(renderSection([forbidden, guard])).toBe(`${START_MARKER}
## Security invariants

Run \`invariant check --changed\` before you commit. It checks the files you changed against these invariants. CI scans the full repository.

### admin-guard

- kind: guard
- severity: block
- scope: \`src/routes/admin.js\`, \`src/api/**\`
- description: Admin endpoints must check the admin role.
- guard: express requireAdmin

### no-dangerous-call

- kind: forbidden
- severity: warn
- scope: \`src/**\`
- description: child_process.exec must not be used.

${END_MARKER}`);
  });

  it("shows the methods of a guard that limits them", () => {
    const withMethods: Invariant = {
      ...guard,
      guard: { framework: "express", guard: "requireAdmin", methods: ["POST", "PUT"] },
    };

    expect(renderSection([withMethods])).toContain("- guard: express requireAdmin (methods: POST, PUT)");
  });
});

describe("applySection", () => {
  it("returns the section alone when the file does not exist", () => {
    expect(applySection(null, SECTION, "AGENTS.md")).toBe(`${SECTION}\n`);
  });

  it("replaces the text between the markers and keeps the text outside them", () => {
    const text = `# Mine\n\nkeep me\n\n${START_MARKER}\nstale\n${END_MARKER}\ntail text\n`;

    expect(applySection(text, SECTION, "AGENTS.md")).toBe(`# Mine\n\nkeep me\n\n${SECTION}\ntail text\n`);
  });

  it("appends the section after one blank line when there are no markers", () => {
    expect(applySection("# Mine\n\nkeep me\n", SECTION, "AGENTS.md")).toBe(`# Mine\n\nkeep me\n\n${SECTION}\n`);
  });

  it("adds the blank line before the section when the file does not end with one", () => {
    expect(applySection("# Mine", SECTION, "AGENTS.md")).toBe(`# Mine\n\n${SECTION}\n`);
  });

  it.each([["<!-- invariant:start -->\nbroken\n"], [`broken\n${END_MARKER}\n`]])(
    "throws and leaves a file with unpaired markers alone",
    (text) => {
      expect(() => applySection(text, SECTION, "AGENTS.md")).toThrow(InvariantError);
    },
  );
});

describe("exportAgents", () => {
  it("creates AGENTS.md with every invariant and leaves it byte-identical on a second run", () => {
    const root = project(expected.invariants.map((entry) => entry.invariant));

    exportAgents(root, "AGENTS.md");

    const first = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(first.startsWith(`${START_MARKER}\n## Security invariants\n`)).toBe(true);
    expect(first.trimEnd().endsWith(END_MARKER)).toBe(true);
    expect(first).toContain("invariant check --changed");
    const ids = [...first.matchAll(/^### (\S+)$/gm)].map((match) => match[1]);
    expect(ids).toEqual(EXPRESS_IDS);
    for (const { invariant } of expected.invariants) {
      for (const field of [invariant.kind, invariant.severity, invariant.description, ...invariant.scope]) {
        expect(first).toContain(field);
      }
    }

    exportAgents(root, "AGENTS.md");

    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(first);
  });

  it("writes CLAUDE.md instead when it is the target", () => {
    const root = project([guard]);

    expect(exportAgents(root, "CLAUDE.md")).toBe(join(root, "CLAUDE.md"));

    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toContain("### admin-guard");
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
  });

  it("keeps a file with unpaired markers unchanged", () => {
    const root = project([guard]);
    writeFileSync(join(root, "AGENTS.md"), `${START_MARKER}\nbroken\n`);

    expect(() => exportAgents(root, "AGENTS.md")).toThrow(InvariantError);

    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(`${START_MARKER}\nbroken\n`);
  });

  it.each([["../outside.md"], [join(dirname(tmpdir()), "invariant-outside.md")]])(
    "refuses the target %j outside the repository root",
    (target) => {
      const root = project([guard]);
      const outside = join(root, target);

      expect(() => exportAgents(root, target)).toThrow(InvariantError);

      expect(existsSync(outside)).toBe(false);
    },
  );

  it("refuses a target that is a symlink to a file outside the root", () => {
    const root = project([guard]);
    const victim = join(mkdtempSync(join(tmpdir(), "invariant-victim-")), "rc");
    writeFileSync(victim, "original\n");
    symlinkSync(victim, join(root, "AGENTS.md"));

    expect(() => exportAgents(root, "AGENTS.md")).toThrow(InvariantError);

    expect(readFileSync(victim, "utf8")).toBe("original\n");
  });

  it("refuses a target under a symlinked directory that leaves the root", () => {
    const root = project([guard]);
    const elsewhere = mkdtempSync(join(tmpdir(), "invariant-elsewhere-"));
    symlinkSync(elsewhere, join(root, "docs"));

    expect(() => exportAgents(root, "docs/AGENTS.md")).toThrow(InvariantError);

    expect(existsSync(join(elsewhere, "AGENTS.md"))).toBe(false);
  });
});
