import type { Language, SinkCatalogId } from "../types";

/** The Opengrep patterns of each sink of the Flow sink catalog, for each language. */
export const SINK_CATALOG: Record<Language, Record<SinkCatalogId, string[]>> = {
  js: { log: [], "http-response": [], analytics: [], "error-report": [] },
  python: { log: [], "http-response": [], analytics: [], "error-report": [] },
};
