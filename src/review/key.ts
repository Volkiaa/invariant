import { createHash } from "node:crypto";
import { compareText } from "../baseline";
import type { FlowParams, ForbiddenParams, GuardParams, Invariant, OrderParams } from "../types";

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort(compareText)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
}

function paramsOf(invariant: Invariant): GuardParams | FlowParams | OrderParams | ForbiddenParams {
  if (invariant.kind === "guard") {
    const { methods } = invariant.guard;
    return methods === undefined ? invariant.guard : { ...invariant.guard, methods: [...methods].sort(compareText) };
  }
  if (invariant.kind === "flow") return invariant.flow;
  if (invariant.kind === "order") return invariant.order;
  return invariant.forbidden;
}

/** The identity of a rule across re-mining: `sha256:` + the hex digest of its canonical JSON. */
export function candidateKey(invariant: Invariant): string {
  const payload = {
    kind: invariant.kind,
    language: invariant.language,
    scope: [...invariant.scope].sort(compareText),
    [invariant.kind]: paramsOf(invariant),
  };
  return `sha256:${createHash("sha256").update(canonicalJson(payload)).digest("hex")}`;
}
