import type { Invariant } from "./types";

const REGEXP_SPECIAL = "\\^$.*+?()[]{}|";

export function isExcluded(path: string, exclude: string[]): boolean {
  return exclude.some((glob) => globToRegExp(glob).test(path));
}

export function matchesScope(path: string, scope: string[], exclude: string[]): boolean {
  return scope.some((glob) => globToRegExp(glob).test(path)) && !isExcluded(path, exclude);
}

export function invariantsForPath(invariants: Invariant[], path: string, exclude: string[]): Invariant[] {
  return invariants.filter((invariant) => matchesScope(path, invariant.scope, exclude));
}

// `**` and `*` match dot segments, and `**` followed by a slash also matches zero directories.
function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let index = 0; index < glob.length; index++) {
    const char = glob.charAt(index);
    if (char === "*" && glob.charAt(index + 1) === "*") {
      index++;
      if (glob.charAt(index + 1) === "/") {
        index++;
        source += "(?:.*/)?";
      } else {
        source += ".*";
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += REGEXP_SPECIAL.includes(char) ? `\\${char}` : char;
    }
  }
  return new RegExp(`^${source}$`);
}
