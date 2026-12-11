import type { HttpMethod } from "../../types";

export function lowerMethodRegex(methods: HttpMethod[] | undefined, defaults: readonly string[]): string {
  return `^(${(methods ?? defaults).map((method) => method.toLowerCase()).join("|")})$`;
}
