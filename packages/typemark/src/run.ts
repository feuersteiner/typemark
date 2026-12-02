// Running the core for the entry points. Internal: not re-exported.

import type { Source } from "./common.js";
import type { Typemark } from "./tree.js";
import type { Core } from "./wasm.js";

const encoder = new TextEncoder();

/**
 * The bytes the core reads. Bytes are passed unchanged, so a byte order mark
 * or invalid UTF-8 is reported as the spec requires (ENC-1, ENC-2); text is
 * encoded as UTF-8.
 */
export function bytes(source: Source): Uint8Array {
  if (typeof source === "string") return encoder.encode(source);
  if (source instanceof Uint8Array) return source;
  throw new TypeError("a Typemark source is a string or a Uint8Array");
}

/** The JSON output of a result as the typed tree. */
export function tree(json: string): Typemark {
  return JSON.parse(json) as Typemark;
}

/** `parse` for a loaded core: no file system. */
export function parseWith(core: Core, source: Source): Typemark {
  return tree(core.run(bytes(source), null).json);
}

/** `html` for a loaded core: no file system. */
export function htmlWith(core: Core, source: Source): string | null {
  return core.run(bytes(source), null).html;
}
