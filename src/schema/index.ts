import { notImplemented } from "../errors";
import type { Invariant, Project } from "../types";

/** Loads and validates `.invariant/` under `root`. Throws InvariantFileError on any invalid file. */
export function loadProject(_root: string): Project {
  throw notImplemented("schema.loadProject");
}

/** Validates the text of one invariant file. `file` is the path used in error messages. */
export function parseInvariant(_file: string, _text: string): Invariant {
  throw notImplemented("schema.parseInvariant");
}

/** Serializes an invariant to the YAML of an invariant file, in the field order of the spec. */
export function invariantToYaml(_invariant: Invariant): string {
  throw notImplemented("schema.invariantToYaml");
}
