import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redact } from "./index";

const githubToken = `ghp_${"a".repeat(36)}`;
const githubPatToken = `github_pat_${"A".repeat(22)}`;
const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";

describe("redact", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["aws access key", `const value = "AKIAIOSFODNN7EXAMPLE";`, `const value = "[REDACTED:aws-access-key]";`],
    ["aws temporary key", `const value = "ASIAIOSFODNN7EXAMPLE";`, `const value = "[REDACTED:aws-access-key]";`],
    ["bare AKIA prefix", `const value = "AKIA";`, `const value = "AKIA";`],
    ["github token", `const value = "${githubToken}";`, `const value = "[REDACTED:github-token]";`],
    ["github fine-grained token", `const value = "${githubPatToken}";`, `const value = "[REDACTED:github-token]";`],
    ["github token with too few chars", `const value = "ghp_abc";`, `const value = "ghp_abc";`],
    [
      "private key block",
      `const value = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----";`,
      `const value = "[REDACTED:private-key]";`,
    ],
    ["truncated private key block", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg", "[REDACTED:private-key]"],
    [
      "public key block",
      `const value = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBg\n-----END PUBLIC KEY-----";`,
      `const value = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBg\n-----END PUBLIC KEY-----";`,
    ],
    [
      "jwt",
      `const value = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";`,
      `const value = "[REDACTED:jwt]";`,
    ],
    ["three dotted parts that are not a jwt", `const value = "app.config.local";`, `const value = "app.config.local";`],
    [
      "jwt followed by punctuation",
      `Authorization failed for Bearer ${jwt}.`,
      `Authorization failed for Bearer [REDACTED:jwt].`,
    ],
    ["slack token", `const value = "xoxb-123456789012-abcdefghijkl";`, `const value = "[REDACTED:slack-token]";`],
    [
      "slack-like string with an unknown prefix",
      `const value = "xoxz-123456789012-abcdefghijkl";`,
      `const value = "xoxz-123456789012-abcdefghijkl";`,
    ],
    [
      "double-quoted assignment",
      `const DB_PASSWORD = "hunter2";`,
      `const DB_PASSWORD = "[REDACTED:secret-assignment]";`,
    ],
    ["single-quoted assignment", `clientSecret: 'hunter2'`, `clientSecret: '[REDACTED:secret-assignment]'`],
    ["triple-double-quoted assignment", `password = """hunter2"""`, `password = """[REDACTED:secret-assignment]"""`],
    ["triple-single-quoted assignment", `secret = '''hunter2'''`, `secret = '''[REDACTED:secret-assignment]'''`],
    [
      "multi-line triple-quoted assignment",
      `password = """hunter\n2"""`,
      `password = """[REDACTED:secret-assignment]"""`,
    ],
    ["template-literal assignment", "const password = `hunter2`;", "const password = `[REDACTED:secret-assignment]`;"],
    [
      "backslash-newline continuation in a quoted value",
      `password = "hunter\
2"`,
      `password = "[REDACTED:secret-assignment]"`,
    ],
    ["json assignment", `{"api_key": "hunter2"}`, `{"api_key": "[REDACTED:secret-assignment]"}`],
    ["assignment from a call", `password = getPassword()`, `password = getPassword()`],
    ["assignment from a field", `token = req.headers.authorization`, `token = req.headers.authorization`],
  ];

  it.each(cases)("%s", (_name, input, expected) => {
    expect(redact(input)).toBe(expected);
  });

  it.each([
    ["a long identifier run", "a".repeat(50_000)],
    ["a long dotted run", "a.".repeat(25_000)],
    ["repeated jwt prefixes", "eyJ".repeat(20_000)],
    ["a jwt prefix followed by dots", `eyJ${".".repeat(50_000)}`],
    ["repeated triple quotes", '"""'.repeat(50_000)],
    ["repeated backticks", "`".repeat(50_000)],
    ["an unterminated escaped assignment", `password = "${"\\".repeat(50_000)}`],
  ])("redacts %s in under 500 ms", (_name, input) => {
    const start = performance.now();
    redact(input);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("is idempotent", () => {
    const once = redact(
      `const value = "AKIAIOSFODNN7EXAMPLE";\nconst gh = "${githubToken}";\npassword = "hunter2";\ntoken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl"`,
    );
    expect(redact(once)).toBe(once);
  });

  it("redacts the express-app admin route", () => {
    const source = readFileSync(new URL("../../fixtures/express-app/src/routes/admin.js", import.meta.url), "utf8");
    const redacted = redact(source);
    expect(redacted).toContain("[REDACTED:aws-access-key]");
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redact(redacted)).toBe(redacted);
  });
});
