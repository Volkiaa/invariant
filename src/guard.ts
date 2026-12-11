import type { GuardParams } from "./types";

export function formatGuard(guard: GuardParams): string {
  const methods = guard.methods === undefined ? "" : ` (methods: ${guard.methods.join(", ")})`;
  return `${guard.framework} ${guard.guard}${methods}`;
}
