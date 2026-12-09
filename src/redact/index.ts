import { notImplemented } from "../errors";

/** Replaces each secret in `text` with a typed placeholder such as `[REDACTED:aws-access-key]`. */
export function redact(_text: string): string {
  throw notImplemented("redact");
}
