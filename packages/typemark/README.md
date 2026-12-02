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

Bytes are passed to the core unchanged, so a byte order mark or invalid UTF-8 is reported as the spec says. A string is encoded as UTF-8 by the standard `TextEncoder`, which turns a lone surrogate into U+FFFD without an `invalid-utf8` diagnostic; pass bytes to have such input reported.

### Errors

- `parseFile` and `htmlFile` throw the Node.js error (such as `ENOENT`) when the file cannot be read, and a `RootError` when the root cannot be read, is not a directory, or does not contain the file.
- Every function throws a `TypemarkError` when the core cannot give a result. Its `reason` is one of:

| `reason` | When |
| --- | --- |
| `input-too-large` | The input does not fit the core's memory: WebAssembly memory is addressed with 32 bits, so input, working memory and output together have at most 4 GiB. |
| `core-failed` | The core stopped while it worked, most often because the document needs more than those 4 GiB. |
| `output-too-large` | The JSON output or the HTML is longer than a JavaScript string can be (about 2^29 characters in V8). `parse` and `parseFile` decode the whole JSON output into one string before `JSON.parse`. |

No failure leaves the core unusable: after `core-failed` the next call starts a new instance of the WebAssembly module. An instance whose memory has grown past 64 MiB is dropped once its document is done with, so a large document does not keep its memory; WebAssembly memory cannot shrink otherwise.

### Size limits

The core needs far more memory than its input, and the JSON output is far larger than the input, because every node of the tree carries its type and range in the spec's indented serialisation. So the limits depend on the shape of the document more than on its size. Measured on one machine (Node.js 22, macOS, arm64):

| Document | Size | `check`: Rust / npm | `json`: Rust / npm | `parseFile()` |
| --- | --- | --- | --- | --- |
| Prose: sections of paragraphs of 80-character lines | 1 MB | 0.17 s, 26 MiB / 0.16 s, 79 MiB | 0.06 s, 67 MiB / 0.43 s, 155 MiB | 0.65 s, 172 MiB |
| | 4 MB | 0.08 s, 95 MiB / 0.46 s, 126 MiB | 0.40 s, 253 MiB / 1.9 s, 418 MiB | 2.1 s, 494 MiB |
| | 16 MB | 0.54 s, 368 MiB / 5.0 s, 307 MiB | 1.9 s, 984 MiB / 13 s, 1.3 GiB | 14 s, 1.7 GiB |
| A collection of items with two fields | 1 MB | 0.09 s, 109 MiB / 0.45 s, 120 MiB | 0.59 s, 343 MiB / 2.4 s, 481 MiB | 4.0 s, 610 MiB |
| | 4 MB | 0.82 s, 396 MiB / 3.5 s, 273 MiB | 3.0 s, 1.2 GiB / 18 s, 1.5 GiB | 21 s, 2.0 GiB |
| | 16 MB | 2.9 s, 1.5 GiB / 12 s, 860 MiB | 10 s, 4.7 GiB / fails after 141 s (exit 2) | fails after 137 s (`core-failed`) |
| One-character lines | 1 MB | 0.61 s, 378 MiB / 1.3 s, 281 MiB | 2.0 s, 871 MiB / 6.5 s, 840 MiB | 9.8 s, 1.2 GiB |
| | 4 MB | 3.8 s, 1.5 GiB / 5.1 s, 935 MiB | 7.7 s, 3.4 GiB / 15 s, 3.0 GiB | fails after 18 s (`output-too-large`) |
| | 16 MB | 14 s, 5.8 GiB / 23 s, 3.5 GiB | 38 s, 13 GiB / fails after 180 s (exit 2) | fails after 222 s (`core-failed`) |

Times are wall-clock and memory is the peak resident size of the process; "Rust" is a release build of the `typemark` command.

The `typemark` command (`npx typemark`) does not turn the tree into a JavaScript string or object: it copies the report, the JSON output and the HTML from the core's memory to its output in pieces, so only the 4 GiB of the core limit it.

## Types

The package declares a type for every node of [`spec/tree.schema.json`](../../spec/tree.schema.json), generated from the schema and checked against it in the tests. Unions are discriminated by `type`, so a `switch` over `node.type` is exhaustive:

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

Besides one type per node (`Document`, `Section`, `Paragraph`, `Text`, `Image`, ...), there are `Typemark`, `Node` and `NodeType`, the `Block` and `Inline` unions, `Range`, `Diagnostic`, and `DiagnosticCode`, the union of the codes in [`spec/diagnostics.json`](../../spec/diagnostics.json). `Layout` and `List` are unions too: a grid layout has string `columns` and `rows` and a row or column layout has `null`; an ordered list has a string `start` and a bullet list `null`. Constraints TypeScript cannot express, such as the digit pattern of offsets, are in the doc comments. The declarations compile with the ES2022 library alone, without the DOM library or Node.js's types.

## Environments

- **Node.js 22 or later**, the `node` export condition. The WebAssembly module is compiled when the package is imported.
- **The `browser` and `default` export conditions** load an entry that fetches `typemark.wasm` next to it with a top-level `await` and imports no Node.js module; after the import, `parse`, `html` and `isValid` are synchronous, and `parseFile` and `htmlFile` throw. It is tested under Node.js with a `fetch` that serves the package's files, not in a browser, and not with a bundler.

## Command line

`npx typemark` runs `check`, `json` and `html` as the Rust [`typemark` command](../../crates/typemark-cli/README.md) does: the same arguments, standard output, standard error and exit status (0 valid, 1 the document has an error, 2 usage or I/O error). The tests compare the two over every conformance fixture, the usage and I/O errors, every documented position of `--help` and `--version`, standard input that is a directory, closed, empty or a large pipe, standard output that is broken, read-only or closed, and multi-megabyte documents.

```sh
npx typemark check notes.tmd
npx typemark json --no-file-system notes.tmd
npx typemark html --root docs docs/guide/notes.tmd > notes.html
```

Every difference from the Rust command:

| Case | Rust `typemark` | `npx typemark` |
| --- | --- | --- |
| `typemark lsp` | Runs the language server. | The language server is not available. The arguments are read the same way: `--version` prints the version and an unknown option or argument is the same usage error, but `--help` prints this package's lsp help, which says so, and where the Rust command would start the server this one exits 2 with a message. `typemark --help` lists `lsp` as not available. |
| A document that needs more than 4 GiB of memory | Limited by the machine. | Exits 2 with `typemark: error: the WebAssembly core stopped (…) with N MiB of its 4096 MiB of memory in use, …`. |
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

`npm pack` and `npm publish` refuse to run (through `prepack`) when `dist/` is missing or older than the sources or the Rust crates it is built from.

The tests run every conformance fixture of [`tests/conformance`](../../tests/conformance/README.md) through the public API and through `npx typemark`, and compare `npx typemark` with the Rust binary (built with cargo, or the one named by `TYPEMARK_BIN`). They also check that `src/tree.ts` is what the generator makes from the spec, that the shipped declarations have exactly the schema's nodes and members and compile on their own, that every fixture's tree type-checks as a `Typemark`, the failures and limits above, the browser entry, and what `npm pack` would publish. Some tests use several gigabytes of memory. `dist/` and `build/` are build output and stay out of Git.
