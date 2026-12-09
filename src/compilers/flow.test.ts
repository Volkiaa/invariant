import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { type FlowInvariant, LANGUAGES, type Language } from "../types";
import { SINK_CATALOG } from "./catalog";
import { fixtureInvariant, markerLocation, REPO_ROOT, runCompiled } from "./testing";

const FIXTURES = ["django-app", "express-app", "fastapi-app", "fastify-app", "nextjs-app"];

const SAMPLES: Record<Language, { file: string; lines: string[] }> = {
  js: {
    file: "app.js",
    lines: [
      "logger.info(user.email);",
      "logger.info({ email: user.email });",
      "logger.info(`x ${user.email}`);",
      'logger.info(user["email"]);',
      "logger.info(user.id);",
      "analytics.track(user.email);",
    ],
  },
  python: {
    file: "app.py",
    lines: [
      "logger.info(user.email)",
      'logger.info({"email": user.email})',
      'logger.info(f"x {user.email}")',
      'logger.info(user["email"])',
      "logger.info(user.id)",
      "analytics.track(user.email)",
    ],
  },
};

function copyFixtureWithoutExpected(fixture: string): string {
  const root = mkdtempSync(join(tmpdir(), `invariant-flow-${fixture}-`));
  cpSync(join(REPO_ROOT, "fixtures", fixture), root, {
    recursive: true,
    filter: (source) => basename(source) !== "expected.json",
  });
  return root;
}

function sampleInvariant(language: Language): FlowInvariant {
  return {
    id: "no-email-in-logs",
    kind: "flow",
    language,
    description: "User email addresses are PII and must never reach the logs.",
    scope: [SAMPLES[language].file],
    severity: "block",
    flow: { sources: ["email"], sinks: ["log"] },
  };
}

function sampleRoot(language: Language): string {
  const root = mkdtempSync(join(tmpdir(), "invariant-flow-sample-"));
  writeFileSync(join(root, SAMPLES[language].file), `${SAMPLES[language].lines.join("\n")}\n`);
  return root;
}

describe("SINK_CATALOG", () => {
  it("holds the patterns of the spec for each sink id and language", () => {
    expect(SINK_CATALOG).toEqual({
      js: {
        log: [
          "console.log(...)",
          "console.info(...)",
          "console.warn(...)",
          "console.error(...)",
          "console.debug(...)",
          "logger.log(...)",
          "logger.info(...)",
          "logger.warn(...)",
          "logger.error(...)",
          "logger.debug(...)",
          "log.log(...)",
          "log.info(...)",
          "log.warn(...)",
          "log.error(...)",
          "log.debug(...)",
        ],
        "http-response": [
          "res.json(...)",
          "res.send(...)",
          "reply.send(...)",
          "Response.json(...)",
          "NextResponse.json(...)",
        ],
        analytics: ["analytics.track(...)", "posthog.capture(...)", "mixpanel.track(...)"],
        "error-report": [
          "Sentry.captureException(...)",
          "Sentry.captureMessage(...)",
          "Sentry.setUser(...)",
          "Sentry.setContext(...)",
        ],
      },
      python: {
        log: [
          "logging.debug(...)",
          "logging.info(...)",
          "logging.warning(...)",
          "logging.error(...)",
          "logging.exception(...)",
          "logging.critical(...)",
          "logger.debug(...)",
          "logger.info(...)",
          "logger.warning(...)",
          "logger.error(...)",
          "logger.exception(...)",
          "logger.critical(...)",
          "print(...)",
        ],
        "http-response": ["JsonResponse(...)", "HttpResponse(...)", "JSONResponse(...)"],
        analytics: ["analytics.track(...)", "posthog.capture(...)"],
        "error-report": [
          "sentry_sdk.capture_exception(...)",
          "sentry_sdk.capture_message(...)",
          "sentry_sdk.set_user(...)",
          "sentry_sdk.set_context(...)",
        ],
      },
    });
  });
});

describe("compileFlow", () => {
  it.each(FIXTURES)("reports the targets and the one violation of the %s flow invariant", async (fixture) => {
    const { invariant, expect: expected } = fixtureInvariant(fixture, "flow");
    const root = copyFixtureWithoutExpected(fixture);

    const { targets, violations } = await runCompiled(invariant, root);

    expect(targets).toHaveLength(expected.targets);
    expect(violations).toHaveLength(1);
    expect({ file: violations[0]?.file, line: violations[0]?.startLine }).toEqual(markerLocation(root, "ref:x2"));
  });

  describe.each(LANGUAGES)("on an inline %s sample", (language) => {
    it("reports every form of the source as a violation", async () => {
      const root = sampleRoot(language);

      const { violations } = await runCompiled(sampleInvariant(language), root);

      expect(violations.map((violation) => violation.startLine)).toEqual([1, 2, 3, 4]);
    });

    it("lists only the sinks that the invariant selects as targets", async () => {
      const root = sampleRoot(language);

      const { targets } = await runCompiled(sampleInvariant(language), root);

      expect(targets.map((target) => target.startLine)).toEqual([1, 2, 3, 4, 5]);
    });
  });
});
