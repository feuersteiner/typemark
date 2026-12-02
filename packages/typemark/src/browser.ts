// The `typemark` package in browsers and bundlers (the `browser` and
// `default` export conditions). It fetches the WebAssembly core next to this
// file with a top-level await, so `parse` and `html` are synchronous once the
// import has finished. There is no file system here: `parseFile` and
// `htmlFile` throw.

import { isValid, RootError, SPEC_VERSION, type FileOptions, type Source } from "./common.js";
import { htmlWith, parseWith } from "./run.js";
import type { Typemark } from "./tree.js";
import { Core } from "./wasm.js";

export type * from "./tree.js";
export { isValid, RootError, SPEC_VERSION };
export type { FileOptions, Source };

const core = new Core();
const url = new URL("./typemark.wasm", import.meta.url);
const response = await fetch(url);
if (!response.ok) {
  throw new Error(`cannot load ${url.href}: HTTP ${response.status}`);
}
const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), core.imports);
core.attach(instance);

/** See the Node.js entry point; the same here. */
export function parse(source: Source): Typemark {
  return parseWith(core, source);
}

/** See the Node.js entry point; the same here. */
export function html(source: Source): string | null {
  return htmlWith(core, source);
}

/** Not available outside Node.js: there is no file system. Always throws. */
export function parseFile(file: string | URL, _options?: FileOptions): Typemark {
  return noFiles(file);
}

/** Not available outside Node.js: there is no file system. Always throws. */
export function htmlFile(file: string | URL, _options?: FileOptions): string | null {
  return noFiles(file);
}

function noFiles(file: string | URL): never {
  throw new Error(
    `typemark: cannot read '${String(file)}': parseFile and htmlFile need Node.js; use parse or html with the file's contents`,
  );
}
