import type { CheckResult, Violation } from "../types";

export const SUMMARY_MARKER = "<!-- invariant:summary -->";

// Only the marker the action appends last counts: the description above it is repository content.
const FINGERPRINT_MARKER = /<!-- invariant:fp=(\S+) -->\s*$/;

/** Only comments of a bot account: the action posts as one, so a human comment cannot fake its markers. */
export function botComments<T extends { user?: { type?: string } | null }>(comments: T[]): T[] {
  return comments.filter((comment) => comment.user?.type === "Bot");
}

export interface InlineComment {
  path: string;
  line: number;
  side: "RIGHT";
  body: string;
}

export function commentedFingerprints(bodies: string[]): Set<string> {
  const found = new Set<string>();
  for (const body of bodies) {
    const fingerprint = FINGERPRINT_MARKER.exec(body)?.[1];
    if (fingerprint !== undefined) found.add(fingerprint);
  }
  return found;
}

/** One inline review comment for each new violation on an added line that no comment carries yet. */
export function inlineComments(
  result: CheckResult,
  added: Map<string, Set<number>>,
  commented: Set<string>,
): InlineComment[] {
  const byInvariant = new Map<string, Violation[]>();
  for (const violation of result.violations) {
    const group = byInvariant.get(violation.invariant);
    if (group) group.push(violation);
    else byInvariant.set(violation.invariant, [violation]);
  }
  const comments: InlineComment[] = [];
  for (const invariant of result.invariants) {
    for (const violation of byInvariant.get(invariant.id) ?? []) {
      if (violation.baselined || commented.has(violation.fingerprint) || !onAddedLine(violation, added)) continue;
      comments.push({
        path: violation.file,
        line: violation.line,
        side: "RIGHT",
        body: inlineCommentBody(violation, invariant.description),
      });
    }
  }
  return comments;
}

export function outsideDiff(violations: Violation[], added: Map<string, Set<number>>): Violation[] {
  return violations.filter((violation) => !violation.baselined && !onAddedLine(violation, added));
}

/** The issue comment body: the result table, the new violations outside the diff and the stale invariants. */
export function summaryBody(result: CheckResult, outside: Violation[]): string {
  const lines = [
    `## Invariant check: ${result.result}`,
    "",
    "| Invariant | Status | Targets | Holding |",
    "| --- | --- | --- | --- |",
  ];
  for (const invariant of result.invariants) {
    lines.push(`| \`${invariant.id}\` | ${invariant.status} | ${invariant.targets} | ${invariant.holding} |`);
  }
  if (outside.length > 0) {
    lines.push("", "### New violations outside this diff", "");
    for (const violation of outside) {
      lines.push(`- \`${violation.invariant}\` at \`${violation.file}:${violation.line}\``);
    }
  }
  const stale = result.invariants.filter((invariant) => invariant.status === "stale");
  if (stale.length > 0) {
    lines.push("", "### Stale invariants", "");
    for (const invariant of stale) lines.push(`- \`${invariant.id}\`: ${invariant.description}`);
  }
  lines.push("");
  if (result.result === "pass" && result.violations.every((violation) => violation.baselined)) {
    lines.push("All invariants hold.", "");
  }
  return lines.join("\n");
}

function onAddedLine(violation: Violation, added: Map<string, Set<number>>): boolean {
  return added.get(violation.file)?.has(violation.line) ?? false;
}

function inlineCommentBody(violation: Violation, description: string): string {
  return [
    `**\`${violation.invariant}\`** found a new violation (severity \`${violation.severity}\`).`,
    "",
    description,
    "",
    `<!-- invariant:fp=${violation.fingerprint} -->`,
    "",
  ].join("\n");
}
