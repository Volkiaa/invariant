/** An error that stops a command. The CLI prints the message to stderr and exits with `exitCode`. */
export class InvariantError extends Error {
  constructor(
    message: string,
    readonly exitCode = 2,
  ) {
    super(message);
    this.name = "InvariantError";
  }
}

/** An invalid file under `.invariant/`. The message names the file and the field. */
export class InvariantFileError extends InvariantError {
  constructor(
    readonly file: string,
    readonly field: string,
    detail: string,
  ) {
    super(`${file}: ${field}: ${detail}`);
    this.name = "InvariantFileError";
  }
}

export function notImplemented(what: string): InvariantError {
  return new InvariantError(`${what} is not implemented yet`);
}
