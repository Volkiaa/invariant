declare const __VERSION__: string;

/** The package version, defined at build time; the dev fallback when a test runner runs the source. */
export const CLI_VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "0.0.0-dev";
