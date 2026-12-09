import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Language, Match, OrderInvariant, OrderParams } from "../types";
import { compileOrder } from "./order";
import { fixtureInvariant, runCompiled } from "./testing";

const FIXTURES = [
  { name: "django-app", violation: { file: "shop/webhook_views.py", line: 15 } },
  { name: "express-app", violation: { file: "src/routes/webhooks.js", line: 15 } },
  { name: "fastapi-app", violation: { file: "app/routes/webhooks.py", line: 21 } },
  { name: "fastify-app", violation: { file: "src/routes/webhooks.js", line: 11 } },
  { name: "nextjs-app", violation: { file: "app/api/webhooks/github/route.ts", line: 5 } },
];

describe.each(FIXTURES)("$name", ({ name, violation }) => {
  it("reports each function that parses a webhook body, and the parse with no verification", async () => {
    const { invariant, expect: expected, root } = fixtureInvariant(name, "order");
    const matches = await runCompiled(invariant, root);
    const found = matches.violations.map((match) => ({ file: match.file, line: match.startLine }));
    expect(found).toEqual([violation]);
    expect(matches.targets).toHaveLength(expected.targets);
  });
});

interface Sample {
  name: string;
  source: string;
  targets: number;
  violations: number[];
}

const JS_SAMPLES: Sample[] = [
  {
    name: "reports a parse before the verification when the function parses again after it",
    source: `function handler(req) {
  const raw = JSON.parse(req.body);
  verifySignature(req);
  const event = JSON.parse(req.body);
}
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "holds when the verification comes first",
    source: `function handler(req) {
  verifySignature(req);
  const event = JSON.parse(req.body);
}
`,
    targets: 1,
    violations: [],
  },
  {
    name: "violates when the parse comes first",
    source: `function handler(req) {
  const event = JSON.parse(req.body);
  verifySignature(req);
}
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "violates when the function never verifies",
    source: `function handler(req) {
  const event = JSON.parse(req.body);
}
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "holds when the verification is inside an if",
    source: `function handler(req) {
  if (req.headers) {
    verifySignature(req);
  }
  const event = JSON.parse(req.body);
}
`,
    targets: 1,
    violations: [],
  },
  {
    name: "ignores a verification in another function",
    source: `function helper(req) {
  verifySignature(req);
}

function handler(req) {
  const event = JSON.parse(req.body);
}
`,
    targets: 1,
    violations: [6],
  },
  {
    name: "counts a verification in a declaration or an await",
    source: `function handler(req) {
  const ok = verifySignature(req);
  const event = JSON.parse(req.body);
}

async function other(req) {
  await verifySignature(req);
  const event = JSON.parse(req.body);
}
`,
    targets: 2,
    violations: [],
  },
  {
    name: "matches JSON.parse and no other dotted call",
    source: `function parsed(req) {
  verifySignature(req);
  const event = JSON.parse(req.body);
}

function other(req) {
  verifySignature(req);
  const event = YAML.parse(req.body);
}
`,
    targets: 1,
    violations: [],
  },
  {
    name: "holds when the parse is inside a try after the verification",
    source: `function handler(req) {
  verifySignature(req);
  try {
    const event = JSON.parse(req.body);
  } catch (error) {
    return;
  }
}
`,
    targets: 1,
    violations: [],
  },
];

const PYTHON_SAMPLES: Sample[] = [
  {
    name: "reports a parse before the verification when the function parses again after it",
    source: `def handler(request):
    raw = json.loads(request.body)
    verify_signature(request)
    event = json.loads(request.body)
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "holds when the verification comes first",
    source: `def handler(request):
    verify_signature(request)
    event = json.loads(request.body)
`,
    targets: 1,
    violations: [],
  },
  {
    name: "violates when the parse comes first",
    source: `def handler(request):
    event = json.loads(request.body)
    verify_signature(request)
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "violates when the function never verifies",
    source: `def handler(request):
    event = json.loads(request.body)
`,
    targets: 1,
    violations: [2],
  },
  {
    name: "holds when the verification is inside an if",
    source: `def handler(request):
    if request.headers:
        verify_signature(request)
    event = json.loads(request.body)
`,
    targets: 1,
    violations: [],
  },
  {
    name: "ignores a verification in another function",
    source: `def helper(request):
    verify_signature(request)


def handler(request):
    event = json.loads(request.body)
`,
    targets: 1,
    violations: [6],
  },
  {
    name: "counts a verification in a declaration or an await",
    source: `def handler(request):
    ok = verify_signature(request)
    event = json.loads(request.body)


async def other(request):
    await verify_signature(request)
    event = json.loads(request.body)
`,
    targets: 2,
    violations: [],
  },
  {
    name: "matches json.loads and no other dotted call",
    source: `def parsed(request):
    verify_signature(request)
    event = json.loads(request.body)


def other(request):
    verify_signature(request)
    event = yaml.safe_load(request.body)
`,
    targets: 1,
    violations: [],
  },
  {
    name: "holds when the parse is inside a try after the verification",
    source: `def handler(request):
    verify_signature(request)
    try:
        event = json.loads(request.body)
    except ValueError:
        return
`,
    targets: 1,
    violations: [],
  },
];

const TWICE = {
  js: {
    source: `function handler(req) {
  const first = JSON.parse(req.body);
  const second = JSON.parse(req.body);
}
`,
    violations: [2, 3],
  },
  python: {
    source: `def handler(request):
    first = json.loads(request.body)
    second = json.loads(request.body)
`,
    violations: [2, 3],
  },
};

const ORDER_PARAMS: Record<Language, OrderParams> = {
  // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
  js: { first: "verifySignature", then: "JSON.parse" },
  // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
  python: { first: "verify_signature", then: "json.loads" },
};

function sampleInvariant(language: Language): OrderInvariant {
  return {
    id: "webhook-verified-first",
    kind: "order",
    language,
    description: "A webhook body is parsed only after its signature is verified.",
    scope: ["**"],
    severity: "block",
    order: ORDER_PARAMS[language],
  };
}

async function scanSample(language: Language, source: string): Promise<{ targets: Match[]; violations: Match[] }> {
  const root = mkdtempSync(join(tmpdir(), "invariant-order-"));
  writeFileSync(join(root, language === "js" ? "handler.js" : "handler.py"), source);
  return runCompiled(sampleInvariant(language), root);
}

describe.each([
  { language: "js" as const, samples: JS_SAMPLES, twice: TWICE.js },
  { language: "python" as const, samples: PYTHON_SAMPLES, twice: TWICE.python },
])("$language sample", ({ language, samples, twice }) => {
  it.each(samples)("$name", async ({ source, targets, violations }) => {
    const matches = await scanSample(language, source);
    expect(matches.violations.map((match) => match.startLine)).toEqual(violations);
    expect(matches.targets).toHaveLength(targets);
  });

  it("reports the target once for a function that parses twice", async () => {
    const matches = await scanSample(language, twice.source);
    expect(matches.targets).toHaveLength(1);
    expect(matches.violations.map((match) => match.startLine)).toEqual(twice.violations);
  });
});

describe.each(["js", "python"] as const)("%s", (language) => {
  it("leaves the fields that compileInvariant owns to compileInvariant", () => {
    const { targetRule, violationRule } = compileOrder(sampleInvariant(language));
    const owned = ["id", "message", "severity", "languages", "paths"];
    for (const rule of [targetRule, violationRule]) {
      expect(Object.keys(rule).filter((key) => owned.includes(key))).toEqual([]);
    }
  });
});
