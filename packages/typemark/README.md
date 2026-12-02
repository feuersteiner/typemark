# typemark

Parse and validate Typemark (`.tmd`) documents from JavaScript and TypeScript, and get their typed JSON tree, diagnostics and HTML. The parser is the Rust core of [Typemark](https://github.com/feuersteiner/typemark) compiled to WebAssembly: this package declares types and moves bytes, and does no parsing of its own. Its results are the core's, byte for byte the same as the `typemark` command's for every conformance fixture.

```js
import { parse, parseFile, html, htmlFile, isValid } from "typemark";

const typemark = parseFile("notes.tmd"); // checks relative references against files
if (!isValid(typemark)) {
  for (const d of typemark.diagnostics) console.error(`${d.range.start}: ${d.code}: ${d.message}`);
}
const page = htmlFile("notes.tmd"); // the HTML, or null when the document has an error
```

## API

Every function is synchronous: the core asks whether referenced files exist while it parses, which Node.js answers with synchronous file system calls.

| Function | Returns |
| --- | --- |
| `parse(source: string \| Uint8Array)` | The `Typemark` object of a document held in memory. There is no file system, so relative references are checked for syntax only and a `reference-check-incomplete` warning appears if any were skipped (spec REF-4). |
| `parseFile(file: string \| FileUrl, options?: { root?: string \| FileUrl })` | The `Typemark` object of a file, with relative references checked against the files under its root: the file's directory by default, or `options.root` (spec REF-3), as the `typemark` command does. A `FileUrl` is a `file:` URL such as a `URL` object. |
| `html(source)`, `htmlFile(file, options?)` | The document's HTML (spec section 17) as the core writes it, or `null` when the document has an error: invalid documents have no HTML. |
| `isValid(typemark: Typemark)` | Whether the document has no diagnostic of severity `error`. This is the definition of spec section 16 and of the core's own `Parsed::is_valid`, applied to the core's diagnostics; the tests check for every conformance fixture that it is true exactly when the core gives HTML. |

A `Typemark` object is exactly the JSON output of spec section 15: `{ document, diagnostics }`, where every node has a `type` and a `range`, and every number, including offsets, is a string. `JSON.stringify(typemark, null, 2) + "\n"` gives the core's JSON output byte for byte.

`SPEC_VERSION` is the version of the specification that the shipped core implements, such as `"1.0.0-draft"` (spec section 1.4). It is versioned separately from the package; `npx typemark --version` prints both, as the Rust command does.

Bytes are passed to the core unchanged, so a byte order mark or invalid UTF-8 is reported as the spec says. A string is encoded as UTF-8 by the standard `TextEncoder`, which turns a lone surrogate into U+FFFD without an `invalid-utf8` diagnostic; pass bytes to have such input reported.

### Errors

- `parseFile` and `htmlFile` throw the Node.js error (such as `ENOENT`) when the file cannot be read, and a `RootError` when the root cannot be read, is not a directory, or does not contain the file.
- A source that is a view of a detached `ArrayBuffer` throws a `TypeError`, and an error thrown while the package reads the caller's bytes (from a `Proxy`, for example) is rethrown unchanged; neither affects the core.
- Every function throws a `TypemarkError` when the core cannot give a result. Its `reason` is one of:

| `reason` | When |
| --- | --- |
| `input-too-large` | The input does not fit the core's memory: WebAssembly memory is addressed with 32 bits, so input, working memory and output together have at most 4 GiB. |
| `core-failed` | The core stopped while it worked, most often because the document needs more than those 4 GiB. |
| `output-too-large` | The JSON output or the HTML is longer than a JavaScript string can be (about 2^29 characters in V8). `parse` and `parseFile` decode the whole JSON output into one string before `JSON.parse`. |
| `nested-call` | A function of the package was called while the core was already parsing, from inside its file system callback. |

No failure leaves the core unusable: after `core-failed` the next call starts a new instance of the WebAssembly module; the other errors keep the instance. An instance whose memory has grown past 64 MiB is dropped once its document is done with, so a large document does not keep its memory; WebAssembly memory cannot shrink otherwise.

### Size limits

The core needs far more memory than its input, and the JSON output is far larger than the input, because every node of the tree carries its type and range in the spec's indented serialisation. So the limit is the core's memory, not a size: what a document needs depends on its shape. Measured on one machine (Node.js 22, macOS, arm64), with generated files of exactly the sizes shown:

| Document | Bytes | `check`: Rust / npm | `json`: Rust / npm | `parseFile()` |
| --- | --- | --- | --- | --- |
| Prose: sections of paragraphs of 80-character lines | 1,052,239 | 0.17 s, 26 MiB / 0.16 s, 79 MiB | 0.06 s, 67 MiB / 0.43 s, 155 MiB | 0.65 s, 172 MiB |
| | 4,196,026 | 0.08 s, 95 MiB / 0.46 s, 126 MiB | 0.40 s, 253 MiB / 1.9 s, 418 MiB | 2.1 s, 494 MiB |
| | 16,784,681 | 0.54 s, 368 MiB / 5.0 s, 307 MiB | 1.9 s, 984 MiB / 13 s, 1.3 GiB | 14 s, 1.7 GiB |
| A collection of items with two fields | 1,048,576 | 0.09 s, 109 MiB / 0.45 s, 120 MiB | 0.59 s, 343 MiB / 2.4 s, 481 MiB | 4.0 s, 610 MiB |
| | 4,194,314 | 0.82 s, 396 MiB / 3.5 s, 273 MiB | 3.0 s, 1.2 GiB / 18 s, 1.5 GiB | 21 s, 2.0 GiB |
| | 16,777,234 | 2.9 s, 1.5 GiB / 12 s, 860 MiB | 10 s, 4.7 GiB / fails after 141 s (exit 2) | fails after 137 s (`core-failed`) |
| One-character lines | 1,048,581 | 0.61 s, 378 MiB / 1.3 s, 281 MiB | 2.0 s, 871 MiB / 6.5 s, 840 MiB | 9.8 s, 1.2 GiB |
| | 4,194,309 | 3.8 s, 1.5 GiB / 5.1 s, 935 MiB | 7.7 s, 3.4 GiB / 15 s, 3.0 GiB | fails after 18 s (`output-too-large`) |
| | 16,777,221 | 14 s, 5.8 GiB / 23 s, 3.5 GiB | 38 s, 13 GiB / fails after 180 s (exit 2) | fails after 222 s (`core-failed`) |

Times are wall-clock and memory is the peak resident size of the process; "Rust" is a release build of the `typemark` command. Close to the limit a slightly larger document can fail: `npx typemark check` passes the 16,777,221-byte file of one-character lines above but fails a 16,780,005-byte one with `core-failed`, with 2722 MiB in use, when the core asks for more memory than is left.

The `typemark` command (`npx typemark`) does not turn the tree into a JavaScript string or object: it copies the report, the JSON output and the HTML from the core's memory to its output in pieces, so the size of the JSON output is not limited by JavaScript's strings, only by the core's memory.

## Types

The package declares a type for every node of [`spec/tree.schema.json`](../../spec/tree.schema.json). `scripts/generate-types.mjs` generates them; it reads each schema object as a kind of position with its own list of keywords, translates every keyword that carries a type, puts the documentation keywords (`title`, `description`, `$comment`, and the constraints `pattern`, `minLength`, `maxLength`, `minItems`, `maxItems`, `uniqueItems`) into doc comments, and refuses anything else with the JSON pointer of the offending keyword. The tests check that `src/tree.ts` is what it generates; that the shipped declarations describe exactly the types a second, separately written reader of the schema finds; that both readers refuse, or change their result for, each of more than 11,000 mutations of the schema (every keyword of a broad list injected or changed at every position, every keyword deleted, every `const`, `enum`, `required` and `$ref` changed), where only documentation mutations may leave the types as they are; and that every fixture's tree type-checks. Unions are discriminated by `type`, so a `switch` over `node.type` is exhaustive:

```ts
import type { Node } from "typemark";

function text(node: Node): string {
  switch (node.type) {
    case "text":
      return node.value;
    case "image":
      return node.alt ?? "";
    case "paragraph":
      return node.children.map(text).join("");
    // ...
    default:
      return "";
  }
}
```

Besides one type per node (`Document`, `Section`, `Paragraph`, `Text`, `Image`, ...), there are `Typemark`, `Node` and `NodeType`, the `Block` and `Inline` unions, `Range`, `Diagnostic`, and `DiagnosticCode`, the union of the codes in [`spec/diagnostics.json`](../../spec/diagnostics.json). `Layout` and `List` are unions too: a grid layout has string `columns` and `rows` and a row or column layout has `null`; an ordered list has a string `start` and a bullet list `null`. Constraints TypeScript cannot express, such as the digit pattern of offsets, are in the doc comments of the members and definitions that carry them. The declarations compile with the ES2022 library alone, without the DOM library or Node.js's types.

## Environments

- **Node.js 22 or later**, the `node` export condition. The WebAssembly module is compiled when the package is imported.
- **The `browser` and `default` export conditions** load an entry that fetches `typemark.wasm` next to it with a top-level `await` and imports no Node.js module; after the import, `parse`, `html` and `isValid` are synchronous, and `parseFile` and `htmlFile` throw. It is tested under Node.js with a `fetch` that serves the package's files, not in a browser, and not with a bundler.

## Command line

`npx typemark` runs `check`, `json` and `html` as the Rust [`typemark` command](../../crates/typemark-cli/README.md) does: the same arguments, standard output, standard error and exit status (0 valid, 1 the document has an error, 2 usage or I/O error). The tests compare the two over every conformance fixture, the usage and I/O errors, every documented position of `--help` and `--version`, standard input that is a directory, closed, empty or a large pipe, standard output that is broken, read-only or closed, a file reached through a symbolic link inside its root, multi-megabyte documents, and a diagnostic report of several MiB.

```sh
npx typemark check notes.tmd
npx typemark json --no-file-system notes.tmd
npx typemark html --root docs docs/guide/notes.tmd > notes.html
```

Every difference from the Rust command:

| Case | Rust `typemark` | `npx typemark` |
| --- | --- | --- |
| `typemark lsp` | Runs the language server. | The language server is not available. The arguments are read the same way: `--version` prints the version and an unknown option or argument is the same usage error, but `--help` prints this package's lsp help, which says so, and where the Rust command would start the server this one exits 2 with a message. `typemark --help` lists `lsp` as not available. |
| A document that needs more memory than the core's 4 GiB | Limited by the machine. | Exits 2 with `typemark: error: the WebAssembly core stopped (…) with N MiB of its 4096 MiB of memory in use, …`. |
| A FILE argument that is not UTF-8 | Reads the file. | Cannot name it (Node.js decodes arguments as UTF-8) and exits 2. A `--root=<DIR>` value that is not UTF-8 gives the Rust command's own usage error. |
| The wording of an operating system error | The C library's, such as `No such file or directory (os error 2)`. | The same format, with libuv's wording, which matches exactly for the errors the tests reach (`ENOENT`, `EISDIR`, `EPIPE`) and may differ for others; on Windows the format differs too. |

Windows is not tested yet.

## Building from source

From this directory, with Node.js 22 or later, and a Rust toolchain with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`):

```sh
npm ci
npm run build     # dist/: crates/typemark-wasm with cargo, then src/ with tsc
npm run check     # type-check the sources, the tests and the scripts (strict)
npm test          # build, then run the tests
npm run generate  # regenerate src/tree.ts after changing the spec
```

`npm pack` and `npm publish` refuse to run (through `prepack`) when a file of `dist/` is missing or older than a file it is built from: its TypeScript source, `tsconfig.json` and `scripts/build.mjs` for the JavaScript and declarations; for the module, the sources and `Cargo.toml` (and `build.rs`) of `crates/typemark` and `crates/typemark-wasm`, the workspace's `Cargo.toml` and `Cargo.lock`, the Rust toolchain files and the cargo configuration, where they exist.

The cargo builds are `--locked --offline`. The module depends on no crate from a registry (a test checks this), so building it needs no network; the Rust binary that the differential tests build does (through the language server), so run `cargo fetch --locked` once before `npm test` on a machine that has not built it.

The tests run every conformance fixture of [`tests/conformance`](../../tests/conformance/README.md) through the public API and through `npx typemark`, and compare `npx typemark` with the Rust binary (built with cargo, or the one named by `TYPEMARK_BIN`). They also check the types as described above, that the declarations compile on their own, the failures and limits above, the browser entry, the `prepack` guard, and what `npm pack` would publish. Some tests use several gigabytes of memory. `dist/` and `build/` are build output and stay out of Git.
