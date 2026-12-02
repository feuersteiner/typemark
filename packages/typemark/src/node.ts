// The `typemark` package on Node.js. Every function is synchronous: the
// WebAssembly core is compiled when the package is imported, and it checks
// references through synchronous file system calls while it parses.

import {
  isValid,
  RootError,
  SPEC_VERSION,
  TypemarkError,
  type FileOptions,
  type FileUrl,
  type Source,
  type TypemarkErrorReason,
} from "./common.js";
import { core, readFile } from "./node-core.js";
import { bytes, htmlOf, treeOf } from "./run.js";
import type { Typemark } from "./tree.js";

export type * from "./tree.js";
export { isValid, RootError, SPEC_VERSION, TypemarkError };
export type { FileOptions, FileUrl, Source, TypemarkErrorReason };

/**
 * Parses a document held in memory and returns its JSON tree and
 * diagnostics, exactly as the spec serialises them (section 15).
 *
 * There is no file system and no source path, so relative references are
 * checked for syntax only and a `reference-check-incomplete` warning appears
 * if any were skipped (REF-4). Use {@link parseFile} to check them.
 *
 * @throws a {@link TypemarkError} when the document is too large for the
 * WebAssembly core or its result too large for a JavaScript string.
 */
export function parse(source: Source): Typemark {
  return treeOf(core, bytes(source), null);
}

/**
 * Reads and parses a source file, checking relative references against the
 * files under its root: the directory that contains the file, or
 * `options.root` (REF-3), as the `typemark` command does.
 *
 * @throws a Node.js file system error when the file cannot be read, a
 * {@link RootError} when the root cannot be read or does not contain the
 * file, and a {@link TypemarkError} as {@link parse} does.
 */
export function parseFile(file: string | FileUrl, options?: FileOptions): Typemark {
  const { source, files } = readFile(file, options);
  return treeOf(core, source, files);
}

/**
 * The HTML of a document held in memory (spec section 17), produced by the
 * core, or `null` when the document has an error: invalid documents have no
 * HTML. References are not checked against files, as with {@link parse},
 * which throws the same errors.
 */
export function html(source: Source): string | null {
  return htmlOf(core, bytes(source), null);
}

/**
 * The HTML of a source file (spec section 17), produced by the core, or
 * `null` when the document has an error. References are checked as with
 * {@link parseFile}, which throws the same errors.
 */
export function htmlFile(file: string | FileUrl, options?: FileOptions): string | null {
  const { source, files } = readFile(file, options);
  return htmlOf(core, source, files);
}
