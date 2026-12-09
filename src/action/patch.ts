/** The new-side line numbers that one file's diff patch adds. */
export function addedLines(patch: string): Set<number> {
  const added = new Set<number>();
  let line = 0;
  for (const text of patch.split("\n")) {
    const start = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)?.[1];
    if (start !== undefined) {
      line = Number(start);
      continue;
    }
    if (line === 0) continue;
    if (text.startsWith("+")) added.add(line++);
    else if (!text.startsWith("-") && !text.startsWith("\\")) line++;
  }
  return added;
}
