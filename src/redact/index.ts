const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "[REDACTED:private-key]"],
  [/(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g, "[REDACTED:aws-access-key]"],
  [
    /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})(?![A-Za-z0-9_])/g,
    "[REDACTED:github-token]",
  ],
  [/(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]+/g, "[REDACTED:slack-token]"],
];

// A candidate is one base64url run; the segment check runs outside the regex so a long run cannot backtrack.
const JWT_CANDIDATE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_.-]*/g;

// The bounded name suffix keeps the scan linear on minified input, where an unbounded suffix restarts at every word.
const SECRET_ASSIGNMENT =
  /((?:password|passwd|secret|token|api_?key)[A-Za-z0-9_.-]{0,64}["']?\s*[:=]\s*)((?:"""|'''|"|'|`))((?:(?!\2)[^\\]|\\[\s\S])*)\2/gi;

function isJwt(candidate: string): boolean {
  const parts = candidate.split(".");
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

function redactJwt(candidate: string): string {
  const token = candidate.replace(/\.+$/, "");
  return isJwt(token) ? `[REDACTED:jwt]${candidate.slice(token.length)}` : candidate;
}

/** Replaces each secret in `text` with a typed placeholder such as `[REDACTED:aws-access-key]`. */
export function redact(text: string): string {
  let redacted = text;
  for (const [pattern, placeholder] of SECRET_PATTERNS) redacted = redacted.replace(pattern, placeholder);
  redacted = redacted.replace(JWT_CANDIDATE, redactJwt);
  return redacted.replace(
    SECRET_ASSIGNMENT,
    (_match, name: string, quote: string) => `${name}${quote}[REDACTED:secret-assignment]${quote}`,
  );
}
