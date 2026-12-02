// The public types and functions that the Node.js and browser entry points
// share. The declarations of this module are part of the public API, so they
// must compile for a consumer with only the ES2022 library: no DOM, no
// Node.js types, no WebAssembly types.

import type { Typemark } from "./tree.js";

/**
 * The version of the Typemark specification that the shipped core
 * implements, as `spec/typemark.md` states it (section 1.4). It is versioned
 * separately from this package; `typemark --version` prints both.
 */
export const SPEC_VERSION = "1.0.0-draft";

/** A source document: text, or the bytes of a file. */
export type Source = string | Uint8Array;

/**
 * A `file:` URL, such as a `URL` object. Declared structurally so that the
 * package's types need neither the DOM library nor Node.js's.
 */
export interface FileUrl {
  readonly href: string;
  readonly protocol: string;
}

/** Options for reading a source file. */
export interface FileOptions {
  /**
   * The root that relative references are resolved against (REF-3). By
   * default it is the directory that contains the file.
   */
  readonly root?: string | FileUrl;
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
 * Why the WebAssembly core could not give a result:
 *
 * - `input-too-large`: the input does not fit the core's memory, which is
 *   addressed with 32 bits (at most 4 GiB, input included).
 * - `core-failed`: the core stopped while it worked, most often because the
 *   document needs more than its 4 GiB of memory. The core is restarted on
 *   the next call.
 * - `output-too-large`: the JSON output or HTML is more than a JavaScript
 *   string can hold (about 2^29 characters in V8).
 * - `nested-call`: a function of the package was called while the core was
 *   already parsing, from inside its file system callback.
 */
export type TypemarkErrorReason = "input-too-large" | "core-failed" | "output-too-large" | "nested-call";

/** The WebAssembly core could not give a result; see {@link TypemarkErrorReason}. */
export class TypemarkError extends Error {
  readonly reason: TypemarkErrorReason;
  constructor(reason: TypemarkErrorReason, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TypemarkError";
    this.reason = reason;
  }
}

/**
 * Whether a document is valid: it has no diagnostic of severity `error`
 * (spec section 16). Warnings do not make a document invalid. This is the
 * core's own definition (`Parsed::is_valid`) applied to the core's
 * diagnostics; the tests check that it agrees with the core for every
 * conformance fixture.
 */
export function isValid(typemark: Typemark): boolean {
  return !typemark.diagnostics.some((d) => d.severity === "error");
}
