// The bridge to the WebAssembly build of the Rust core (crates/typemark-wasm).
// It only moves bytes: every result, including validity, HTML and the
// positions of diagnostics, comes from the core.

/** The exports of the module; see crates/typemark-wasm/README.md. */
interface Exports {
  readonly memory: WebAssembly.Memory;
  typemark_input(len: number): number;
  typemark_parse(sourceLen: number, directoryLen: number, checked: number): number;
  typemark_json_ptr(): number;
  typemark_json_len(): number;
  typemark_html_ptr(): number;
  typemark_html_len(): number;
  typemark_positions_ptr(): number;
  typemark_positions_len(): number;
  typemark_clear(): void;
}

const FUNCTIONS = [
  "typemark_input",
  "typemark_parse",
  "typemark_json_ptr",
  "typemark_json_len",
  "typemark_html_ptr",
  "typemark_html_len",
  "typemark_positions_ptr",
  "typemark_positions_len",
  "typemark_clear",
] as const;

/** `typemark_parse` flags. */
const VALID = 1;
const HAS_HTML = 2;
const BAD_LENGTHS = 0xffffffff;

/** Path segments are joined by U+0000 when they cross the module boundary. */
const SEPARATOR = "\0";

/**
 * Whether a path below the root names an existing file or directory (REF-4).
 * The path is given as segments, already resolved: no `.`, `..` or empty
 * segments; no segments at all for the root itself.
 */
export type Exists = (segments: readonly string[]) => boolean;

/** A file system to check relative references against (REF-3, REF-4). */
export interface Files {
  /** The source file's directory, as segments relative to the root. */
  readonly directory: readonly string[];
  readonly exists: Exists;
}

/** What the core produced for one input. */
export interface Result {
  /** The JSON output (spec section 15), exactly as the core serialised it. */
  readonly json: string;
  /** Whether the document has no error (spec section 16). */
  readonly valid: boolean;
  /** The HTML (spec section 17); `null` exactly when the document is invalid. */
  readonly html: string | null;
  /**
   * The 1-based line and column of each diagnostic's start, in the order of
   * the diagnostics: `[line0, column0, line1, column1, ...]`.
   */
  readonly positions: readonly number[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** One instance of the module. Calls are synchronous and not re-entrant. */
export class Core {
  #exports: Exports | undefined;
  #exists: Exists | null = null;

  /** The imports to instantiate the module with. */
  readonly imports: WebAssembly.Imports = {
    typemark: {
      exists: (ptr: number, len: number): number => {
        const exists = this.#exists;
        if (exists === null) return 0;
        const path = decoder.decode(this.#bytes(ptr, len));
        return exists(path === "" ? [] : path.split(SEPARATOR)) ? 1 : 0;
      },
    },
  };

  /** Connects to an instance created with {@link Core.imports}. */
  attach(instance: WebAssembly.Instance): this {
    const exports = instance.exports;
    if (!(exports["memory"] instanceof WebAssembly.Memory)) {
      throw new Error("typemark.wasm does not export its memory");
    }
    for (const name of FUNCTIONS) {
      if (typeof exports[name] !== "function") {
        throw new Error(`typemark.wasm does not export ${name}`);
      }
    }
    this.#exports = exports as unknown as Exports;
    return this;
  }

  /**
   * Parses a source file's bytes. With `files`, relative references are
   * checked against them; without, they are not and a
   * `reference-check-incomplete` warning says so when it matters (REF-4).
   */
  run(source: Uint8Array, files: Files | null): Result {
    const exports = this.#exports;
    if (exports === undefined) throw new Error("the typemark core is not loaded");
    if (this.#exists !== null) throw new Error("the typemark core is busy: calls cannot be nested");
    const directory = files === null ? new Uint8Array(0) : encoder.encode(files.directory.join(SEPARATOR));
    const start = exports.typemark_input(source.length + directory.length) >>> 0;
    const memory = new Uint8Array(exports.memory.buffer);
    memory.set(source, start);
    memory.set(directory, start + source.length);
    // The core calls `exists` back while it parses.
    this.#exists = files === null ? null : files.exists;
    let flags: number;
    try {
      flags = exports.typemark_parse(source.length, directory.length, files === null ? 0 : 1) >>> 0;
    } finally {
      this.#exists = null;
    }
    if (flags === BAD_LENGTHS) throw new Error("typemark.wasm rejected the input lengths");
    try {
      const json = decoder.decode(this.#bytes(exports.typemark_json_ptr(), exports.typemark_json_len()));
      const html =
        (flags & HAS_HTML) === 0
          ? null
          : decoder.decode(this.#bytes(exports.typemark_html_ptr(), exports.typemark_html_len()));
      const count = exports.typemark_positions_len() >>> 0;
      const view = new DataView(exports.memory.buffer, exports.typemark_positions_ptr() >>> 0, count * 4);
      const positions: number[] = [];
      for (let i = 0; i < count; i++) positions.push(view.getUint32(i * 4, true));
      return { json, valid: (flags & VALID) !== 0, html, positions };
    } finally {
      exports.typemark_clear();
    }
  }

  /** A view of the module's memory. Taken afresh, as memory can grow. */
  #bytes(ptr: number, len: number): Uint8Array {
    const exports = this.#exports;
    if (exports === undefined) throw new Error("the typemark core is not loaded");
    return new Uint8Array(exports.memory.buffer, ptr >>> 0, len >>> 0);
  }
}
