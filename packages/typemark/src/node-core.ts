// The core on Node.js: the WebAssembly module next to this file, compiled
// and instantiated synchronously when this module is first imported.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { FileOptions } from "./common.js";
import { locate } from "./files.js";
import { Core, type Files } from "./wasm.js";

const core = new Core();
const module = new WebAssembly.Module(readFileSync(new URL("./typemark.wasm", import.meta.url)));
core.attach(new WebAssembly.Instance(module, core.imports));

export { core };

/** A path given as a string or a `file:` URL. */
export function filePath(value: string | URL): string {
  return typeof value === "string" ? value : fileURLToPath(value);
}

/**
 * Reads a source file and locates it under its root. File system errors are
 * thrown as Node.js reports them; a root problem as a `RootError`.
 */
export function readFile(file: string | URL, options: FileOptions = {}): { source: Uint8Array; files: Files } {
  const name = filePath(file);
  const source = readFileSync(name);
  const files = locate(name, options.root === undefined ? undefined : filePath(options.root));
  return { source, files };
}
