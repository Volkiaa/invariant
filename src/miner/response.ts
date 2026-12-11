import { z } from "zod";
import { type Candidate, FRAMEWORKS, HTTP_METHODS, LANGUAGES, SINK_CATALOG_IDS } from "../types";

const MAX_CANDIDATES = 50;

const candidateFields = {
  id: z.string(),
  language: z.enum(LANGUAGES),
  description: z.string(),
  scope: z.array(z.string()).min(1),
  rationale: z.string(),
};

const candidateSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...candidateFields,
    kind: z.literal("guard"),
    guard: z.strictObject({
      framework: z.enum(FRAMEWORKS),
      guard: z.string(),
      methods: z.array(z.enum(HTTP_METHODS)).optional(),
    }),
  }),
  z.strictObject({
    ...candidateFields,
    kind: z.literal("flow"),
    flow: z.strictObject({
      sources: z.array(z.string()).min(1),
      sinks: z.array(z.enum(SINK_CATALOG_IDS)).min(1),
    }),
  }),
  z.strictObject({
    ...candidateFields,
    kind: z.literal("order"),
    order: z.strictObject({
      first: z.string(),
      // biome-ignore lint/suspicious/noThenProperty: `then` is the field name of the spec's order params block
      then: z.string(),
    }),
  }),
  z.strictObject({
    ...candidateFields,
    kind: z.literal("forbidden"),
    forbidden: z.strictObject({ call: z.string() }),
  }),
]);

const responseSchema = z.strictObject({
  candidates: z
    .array(candidateSchema)
    .max(MAX_CANDIDATES)
    .refine((candidates) => new Set(candidates.map((candidate) => candidate.id)).size === candidates.length, {
      message: "candidate ids must be unique",
    }),
});

/** Parses the candidate response of the LLM. Throws an Error holding the validation error. */
export function parseCandidateResponse(raw: string): Candidate[] {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch (error) {
    throw new Error(`the response is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const result = responseSchema.safeParse(doc);
  if (!result.success) throw new Error(z.prettifyError(result.error));
  return result.data.candidates;
}
