// The core on Node.js: the WebAssembly module next to this file, compiled
// synchronously when this module is first imported and instantiated on first
// use (and again after a failure).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { FileOptions, FileUrl } from "./common.js";
import { locate } from "./files.js";
import { Core, type Files } from "./wasm.js";

const module = new WebAssembly.Module(readFileSync(new URL("./typemark.wasm", import.meta.url)));
const core = new Core((imports) => new WebAssembly.Instance(module, imports));

export { core };

/** A path given as a string or a `file:` URL. */
export function filePath(value: string | FileUrl): string {
  return typeof value === "string" ? value : fileURLToPath(value.href);
}

/**
 * Reads a source file and locates it under its root. File system errors are
 * thrown as Node.js reports them; a root problem as a `RootError`.
 */
export function readFile(file: string | FileUrl, options: FileOptions = {}): { source: Uint8Array; files: Files } {
  const name = filePath(file);
  const source = readFileSync(name);
  const files = locate(name, options.root === undefined ? undefined : filePath(options.root));
  return { source, files };
}
