import type { CompiledRules, FlowInvariant } from "../types";
import { SINK_CATALOG } from "./catalog";

export function compileFlow(invariant: FlowInvariant): CompiledRules {
  const sinks = invariant.flow.sinks.flatMap((sink) => SINK_CATALOG[invariant.language][sink]);
  return {
    targetRule: { patterns: [{ "pattern-either": sinks.map((pattern) => ({ pattern })) }] },
    violationRule: {
      mode: "taint",
      "pattern-sources": invariant.flow.sources.flatMap((field) => [
        { pattern: `$X.${field}` },
        { pattern: `$X["${field}"]` },
      ]),
      "pattern-sinks": sinks.map((pattern) => ({ pattern })),
    },
  };
}
