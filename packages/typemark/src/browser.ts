// The `typemark` package for the `browser` and `default` export conditions.
// It fetches the WebAssembly core next to this file with a top-level await,
// so `parse` and `html` are synchronous once the import has finished. There
// is no file system here: `parseFile` and `htmlFile` throw. After a failure
// the core is instantiated again synchronously from the compiled module.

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
import { bytes, htmlOf, treeOf } from "./run.js";
import type { Typemark } from "./tree.js";
import { Core } from "./wasm.js";

export type * from "./tree.js";
export { isValid, RootError, SPEC_VERSION, TypemarkError };
export type { FileOptions, FileUrl, Source, TypemarkErrorReason };

const url = new URL("./typemark.wasm", import.meta.url);
const response = await fetch(url);
if (!response.ok) {
  throw new Error(`cannot load ${url.href}: HTTP ${response.status}`);
}
const module = await WebAssembly.compile(await response.arrayBuffer());
const create = (imports: WebAssembly.Imports) => new WebAssembly.Instance(module, imports);
const core = new Core(create);
// The first instance is made asynchronously, as browsers prefer.
core.adopt(await WebAssembly.instantiate(module, core.imports));

/** See the Node.js entry point; the same here. */
export function parse(source: Source): Typemark {
  return treeOf(core, bytes(source), null);
}

/** See the Node.js entry point; the same here. */
export function html(source: Source): string | null {
  return htmlOf(core, bytes(source), null);
}

/** Not available outside Node.js: there is no file system. Always throws. */
export function parseFile(file: string | FileUrl, _options?: FileOptions): Typemark {
  return noFiles(file);
}

/** Not available outside Node.js: there is no file system. Always throws. */
export function htmlFile(file: string | FileUrl, _options?: FileOptions): string | null {
  return noFiles(file);
}

function noFiles(file: string | FileUrl): never {
  throw new Error(
    `typemark: cannot read '${typeof file === "string" ? file : file.href}': parseFile and htmlFile need Node.js; use parse or html with the file's contents`,
  );
}
