import type { CheckResult, Invariant, Violation } from "../types";

export interface SarifLog {
  version: "2.1.0";
  $schema: string;
  runs: SarifRun[];
}

interface SarifRun {
  tool: { driver: { name: string; informationUri: string; rules: SarifRule[] } };
  results: SarifResult[];
}

interface SarifRule {
  id: string;
  shortDescription: { text: string };
  properties: { tags: string[] };
}

interface SarifResult {
  ruleId: string;
  level: "error" | "warning";
  message: { text: string };
  locations: {
    physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } };
  }[];
  partialFingerprints: Record<string, string>;
}

const SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json";
const INFORMATION_URI = "https://github.com/Volkiaa/invariant";

/** Converts the new violations of a check result to a SARIF 2.1.0 log. */
export function toSarif(result: CheckResult, invariants: Invariant[]): SarifLog {
  const byInvariant = new Map<string, Violation[]>();
  for (const violation of result.violations) {
    if (violation.baselined) continue;
    const group = byInvariant.get(violation.invariant);
    if (group) group.push(violation);
    else byInvariant.set(violation.invariant, [violation]);
  }

  const rules: SarifRule[] = [];
  const results: SarifResult[] = [];
  for (const invariant of invariants) {
    const violations = byInvariant.get(invariant.id);
    if (!violations) continue;
    rules.push({
      id: invariant.id,
      shortDescription: { text: invariant.description },
      properties: { tags: ["security", invariant.kind] },
    });
    for (const violation of violations) {
      results.push({
        ruleId: invariant.id,
        level: violation.severity === "block" ? "error" : "warning",
        message: { text: invariant.description },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: violation.file },
              region: { startLine: violation.line },
            },
          },
        ],
        partialFingerprints: { "invariantFingerprint/v1": violation.fingerprint },
      });
    }
  }

  return {
    version: "2.1.0",
    $schema: SCHEMA_URL,
    runs: [
      {
        tool: { driver: { name: "invariant", informationUri: INFORMATION_URI, rules } },
        results,
      },
    ],
  };
}
