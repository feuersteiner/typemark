// The bridge to the WebAssembly build of the Rust core (crates/typemark-wasm).
// It only moves bytes: every result, including validity, HTML and the
// diagnostic report, comes from the core.
//
// No failure leaves the module unusable. If the module traps (most often
// because a document needs more than the 4 GiB of memory WebAssembly allows),
// the instance is dropped, the call throws a `TypemarkError` with the reason
// "core-failed", and the next call starts a fresh instance. An instance whose
// memory has grown past `RETAINED_MEMORY` is dropped once its document is
// released, so that a large document does not keep its memory.

import { TypemarkError } from "./common.js";

/** The exports of the module; see crates/typemark-wasm/README.md. */
interface Exports {
  readonly memory: WebAssembly.Memory;
  typemark_input(len: number): number;
  typemark_parse(sourceLen: number, directoryLen: number, checked: number): number;
  typemark_render(what: number): number;
  typemark_output_ptr(): number;
  typemark_output_len(): number;
  typemark_clear(): void;
}

const FUNCTIONS = [
  "typemark_input",
  "typemark_parse",
  "typemark_render",
  "typemark_output_ptr",
  "typemark_output_len",
  "typemark_clear",
] as const;

/** `typemark_parse` results. */
const VALID = 1;
const BAD_LENGTHS = 0xffffffff;

/** The renderings, with the module's numbers. */
const RENDERINGS = { json: 0, html: 1, report: 2 } as const;
export type Rendering = keyof typeof RENDERINGS;

/** The most bytes the module can take: its memory is addressed with 32 bits. */
const MAX_INPUT = 0xffffffff;
/** An instance with more memory than this is dropped when its document is released. */
export const RETAINED_MEMORY = 64 * 1024 * 1024;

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

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * The core, on one instance of the module at a time. Calls are synchronous
 * and not re-entrant. A document is parsed with {@link Core.parse}, rendered
 * and read any number of times, and released with {@link Core.release}.
 */
export class Core {
  readonly #create: (imports: WebAssembly.Imports) => WebAssembly.Instance;
  #exports: Exports | undefined;
  /** The file system while the core parses, or `null`. */
  #exists: Exists | null = null;
  /** What the file system callback threw during this parse, if anything. */
  #thrown: { error: unknown } | null = null;
  #parsing = false;
  #instances = 0;

  /** The imports every instance is created with. */
  readonly imports: WebAssembly.Imports = {
    typemark: {
      // This function never throws: the module calls it from Rust frames,
      // which must not be unwound. Errors are rethrown after the parse.
      exists: (ptr: number, len: number): number => {
        try {
          const exists = this.#exists;
          if (exists === null || this.#thrown !== null) return 0;
          const path = decoder.decode(this.#view(ptr, len));
          return exists(path === "" ? [] : path.split(SEPARATOR)) ? 1 : 0;
        } catch (error) {
          this.#thrown ??= { error };
          return 0;
        }
      },
    },
  };

  /**
   * @param create makes a new instance of the module with the given imports,
   * synchronously; it is called on first use and after a failure.
   */
  constructor(create: (imports: WebAssembly.Imports) => WebAssembly.Instance) {
    this.#create = create;
  }

  /** Uses an instance already made with {@link Core.imports}. */
  adopt(instance: WebAssembly.Instance): void {
    this.#exports = checked(instance);
    this.#instances++;
  }

  /** Whether a module instance is currently alive (for tests). */
  get instantiated(): boolean {
    return this.#exports !== undefined;
  }

  /** How many instances have been made so far (for tests). */
  get instances(): number {
    return this.#instances;
  }

  /**
   * Parses a source file's bytes and keeps the document for rendering. With
   * `files`, relative references are checked against them; without, they
   * are not and a `reference-check-incomplete` warning says so when it
   * matters (REF-4). Returns whether the document is valid.
   */
  parse(source: Uint8Array, files: Files | null): boolean {
    if (this.#parsing) {
      throw new TypemarkError("nested-call", "the typemark core is busy: a call from inside a file system callback cannot be served");
    }
    // A view of a detached buffer reads as empty; it is the caller's mistake,
    // not an empty document.
    if ((source.buffer as { detached?: boolean }).detached === true) {
      throw new TypeError("the source's ArrayBuffer is detached");
    }
    const directory = files === null ? new Uint8Array(0) : encoder.encode(files.directory.join(SEPARATOR));
    const length = source.length + directory.length;
    if (length > MAX_INPUT) {
      throw new TypemarkError(
        "input-too-large",
        `the document has ${source.length} bytes; the WebAssembly core takes at most ${MAX_INPUT}`,
      );
    }
    this.#parsing = true;
    this.#exists = files === null ? null : files.exists;
    this.#thrown = null;
    try {
      const start = this.#call((exports) => exports.typemark_input(length) >>> 0);
      if (start === 0) {
        throw new TypemarkError(
          "input-too-large",
          `the WebAssembly core has no memory for a document of ${source.length} bytes`,
        );
      }
      // Reading the caller's bytes happens outside `#call`: an error there
      // (a Proxy whose reads throw, for example) is the caller's and is
      // rethrown unchanged, and the instance is kept.
      try {
        const memory = new Uint8Array((this.#exports as Exports).memory.buffer);
        memory.set(source, start);
        memory.set(directory, start + source.length);
      } catch (error) {
        this.release();
        throw error;
      }
      const flags = this.#call(
        (exports) => exports.typemark_parse(source.length, directory.length, files === null ? 0 : 1) >>> 0,
      );
      if (this.#thrown !== null) {
        const { error } = this.#thrown;
        this.release();
        throw error;
      }
      if (flags === BAD_LENGTHS) throw new Error("typemark.wasm rejected the input lengths");
      return (flags & VALID) !== 0;
    } finally {
      this.#parsing = false;
      this.#exists = null;
      this.#thrown = null;
    }
  }

  /**
   * Renders the parsed document and returns the rendering's length in
   * bytes, or `null` when there is none (the HTML of an invalid document).
   */
  render(what: Rendering): number | null {
    return this.#call((exports) =>
      exports.typemark_render(RENDERINGS[what]) === 0 ? null : exports.typemark_output_len() >>> 0,
    );
  }

  /** The last rendering as a string. */
  text(): string {
    const [ptr, len] = this.#call((exports) => [exports.typemark_output_ptr(), exports.typemark_output_len()] as const);
    const bytes = this.#view(ptr, len);
    try {
      return decoder.decode(bytes);
    } catch (error) {
      throw tooLarge(error, bytes.length);
    }
  }

  /** The last rendering in copies of at most `size` bytes. */
  *chunks(size: number): Generator<Uint8Array> {
    const length = this.#call((exports) => exports.typemark_output_len() >>> 0);
    for (let offset = 0; offset < length; offset += size) {
      const end = Math.min(length, offset + size);
      const ptr = this.#call((exports) => exports.typemark_output_ptr() >>> 0);
      yield this.#view(ptr + offset, end - offset).slice();
    }
  }

  /** Releases the document, and the instance if its memory has grown large. */
  release(): void {
    const exports = this.#exports;
    if (exports === undefined) return;
    if (exports.memory.buffer.byteLength > RETAINED_MEMORY) {
      this.#exports = undefined;
      return;
    }
    this.#call((e) => e.typemark_clear());
  }

  /**
   * Calls exports of the module, starting an instance if needed and dropping
   * it if it traps. `body` does nothing but call exports, so anything thrown
   * here comes from the module: the import never throws.
   */
  #call<T>(body: (exports: Exports) => T): T {
    if (this.#exports === undefined) {
      this.#exports = checked(this.#create(this.imports));
      this.#instances++;
    }
    const exports = this.#exports;
    try {
      return body(exports);
    } catch (error) {
      // After a trap the instance's state is unknown, so it is dropped.
      this.#exports = undefined;
      const used = Math.round(exports.memory.buffer.byteLength / (1024 * 1024));
      throw new TypemarkError(
        "core-failed",
        `the WebAssembly core stopped (${error instanceof Error ? error.message : String(error)}) with ${used} MiB of its 4096 MiB of memory in use, most often because the document needs more`,
        { cause: error },
      );
    }
  }

  /** A view of the module's memory. Taken afresh, as memory can grow. */
  #view(ptr: number, len: number): Uint8Array {
    const exports = this.#exports;
    if (exports === undefined) throw new Error("the typemark core is not loaded");
    return new Uint8Array(exports.memory.buffer, ptr >>> 0, len >>> 0);
  }
}

/** The `TypemarkError` for a result JavaScript cannot hold, or the error itself. */
export function tooLarge(error: unknown, bytes: number): unknown {
  // V8 throws a RangeError for a string or array it cannot make; Node.js's
  // TextDecoder an Error with the code ERR_STRING_TOO_LONG.
  const code = (error as { code?: unknown } | null)?.code;
  if (!(error instanceof RangeError) && code !== "ERR_STRING_TOO_LONG") return error;
  return new TypemarkError(
    "output-too-large",
    `the result has ${bytes} bytes of JSON or HTML, more than a JavaScript string or object can hold (${error instanceof Error ? error.message : String(error)})`,
    { cause: error },
  );
}

/** The exports of an instance, checked. */
function checked(instance: WebAssembly.Instance): Exports {
  const exports = instance.exports;
  if (!(exports["memory"] instanceof WebAssembly.Memory)) {
    throw new Error("typemark.wasm does not export its memory");
  }
  for (const name of FUNCTIONS) {
    if (typeof exports[name] !== "function") throw new Error(`typemark.wasm does not export ${name}`);
  }
  return exports as unknown as Exports;
}
