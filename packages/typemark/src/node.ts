// The `typemark` package on Node.js. Every function is synchronous: the
// WebAssembly core is loaded when the package is imported, and it checks
// references through synchronous file system calls while it parses.

import { isValid, RootError, SPEC_VERSION, type FileOptions, type Source } from "./common.js";
import { core, readFile } from "./node-core.js";
import { htmlWith, parseWith, tree } from "./run.js";
import type { Typemark } from "./tree.js";

export type * from "./tree.js";
export { isValid, RootError, SPEC_VERSION };
export type { FileOptions, Source };

/**
 * Parses a document held in memory and returns its JSON tree and
 * diagnostics, exactly as the spec serialises them (section 15).
 *
 * There is no file system and no source path, so relative references are
 * checked for syntax only and a `reference-check-incomplete` warning appears
 * if any were skipped (REF-4). Use {@link parseFile} to check them.
 */
export function parse(source: Source): Typemark {
  return parseWith(core, source);
}

/**
 * Reads and parses a source file, checking relative references against the
 * files under its root: the directory that contains the file, or
 * `options.root` (REF-3), as the `typemark` command does.
 *
 * @throws a Node.js file system error when the file cannot be read, and a
 * {@link RootError} when the root cannot be read or does not contain the file.
 */
export function parseFile(file: string | URL, options?: FileOptions): Typemark {
  const { source, files } = readFile(file, options);
  return tree(core.run(source, files).json);
}

/**
 * The HTML of a document held in memory (spec section 17), produced by the
 * core, or `null` when the document has an error: invalid documents have no
 * HTML. References are not checked against files, as with {@link parse}.
 */
export function html(source: Source): string | null {
  return htmlWith(core, source);
}

/**
 * The HTML of a source file (spec section 17), produced by the core, or
 * `null` when the document has an error. References are checked as with
 * {@link parseFile}, which throws the same errors.
 */
export function htmlFile(file: string | URL, options?: FileOptions): string | null {
  const { source, files } = readFile(file, options);
  return core.run(source, files).html;
}
