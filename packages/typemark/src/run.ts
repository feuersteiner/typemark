// Running the core for the entry points. Internal: not re-exported.

import type { Source } from "./common.js";
import type { Typemark } from "./tree.js";
import { tooLarge, type Core, type Files } from "./wasm.js";

const encoder = new TextEncoder();

/**
 * The bytes the core reads. Bytes are passed unchanged, so a byte order mark
 * or invalid UTF-8 is reported as the spec requires (ENC-1, ENC-2); text is
 * encoded as UTF-8 by the standard `TextEncoder`, which turns a lone
 * surrogate into U+FFFD.
 */
export function bytes(source: Source): Uint8Array {
  if (typeof source === "string") return encoder.encode(source);
  if (source instanceof Uint8Array) return source;
  throw new TypeError("a Typemark source is a string or a Uint8Array");
}

/** The typed tree of a document. */
export function treeOf(core: Core, source: Uint8Array, files: Files | null): Typemark {
  core.parse(source, files);
  try {
    core.render("json");
    const json = core.text();
    try {
      return JSON.parse(json) as Typemark;
    } catch (error) {
      throw tooLarge(error, json.length);
    }
  } finally {
    core.release();
  }
}

/** The HTML of a document, or `null` when it is invalid. */
export function htmlOf(core: Core, source: Uint8Array, files: Files | null): string | null {
  core.parse(source, files);
  try {
    return core.render("html") === null ? null : core.text();
  } finally {
    core.release();
  }
}
