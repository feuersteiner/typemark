// The public types and functions that the Node.js and browser entry points
// share. The declarations of this module are part of the public API, so it
// must not refer to the WebAssembly bridge: consumers compile against them
// without the DOM library's WebAssembly types.

import type { Typemark } from "./tree.js";

/**
 * The version of the Typemark specification that the shipped core
 * implements, as `spec/typemark.md` states it (section 1.4). It is versioned
 * separately from this package; `typemark --version` prints both.
 */
export const SPEC_VERSION = "1.0.0-draft";

/** A source document: text, or the bytes of a file. */
export type Source = string | Uint8Array;

/** Options for reading a source file. */
export interface FileOptions {
  /**
   * The root that relative references are resolved against (REF-3). By
   * default it is the directory that contains the file.
   */
  readonly root?: string | URL;
}

/**
 * A source file cannot be located under its root: the root cannot be read or
 * is not a directory, a path cannot be resolved, or the file is outside the
 * root, which is a usage error rather than a diagnostic (REF-3).
 */
export class RootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RootError";
  }
}

/**
 * Whether a document is valid: it has no diagnostic of severity `error`
 * (spec section 16). Warnings do not make a document invalid. The
 * diagnostics, and so the answer, are the core's.
 */
export function isValid(typemark: Typemark): boolean {
  return !typemark.diagnostics.some((d) => d.severity === "error");
}
