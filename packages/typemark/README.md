# typemark

Parse and validate Typemark (`.tmd`) documents from JavaScript and TypeScript, and get their typed JSON tree, diagnostics and HTML. The parser is the Rust core of [Typemark](https://github.com/feuersteiner/typemark) compiled to WebAssembly: this package declares types and moves bytes, and does no parsing of its own. Every result is the core's, byte for byte the same as the `typemark` command's.

```js
import { parse, parseFile, html, htmlFile, isValid } from "typemark";

const typemark = parseFile("notes.tmd"); // checks relative references against files
if (!isValid(typemark)) {
  for (const d of typemark.diagnostics) console.error(`${d.range.start}: ${d.code}: ${d.message}`);
}
const page = htmlFile("notes.tmd"); // the HTML, or null when the document has an error
```

## API

Every function is synchronous. The WebAssembly module is loaded once, when the package is imported, and the core asks whether referenced files exist while it parses, which Node.js answers with synchronous file system calls. A synchronous `parse` also fits where a tree is needed at render time.

| Function | Returns |
| --- | --- |
| `parse(source: string \| Uint8Array)` | The `Typemark` object of a document held in memory. There is no file system, so relative references are checked for syntax only and a `reference-check-incomplete` warning appears if any were skipped (spec REF-4). |
| `parseFile(file: string \| URL, options?: { root?: string \| URL })` | The `Typemark` object of a file, with relative references checked against the files under its root: the file's directory by default, or `options.root` (spec REF-3), as the `typemark` command does. |
| `html(source)`, `htmlFile(file, options?)` | The document's HTML (spec section 17) as the core writes it, or `null` when the document has an error: invalid documents have no HTML. |
| `isValid(typemark: Typemark)` | Whether the document has no diagnostic of severity `error` (spec section 16); warnings do not count. |

A `Typemark` object is exactly the JSON output of spec section 15: `{ document, diagnostics }`, where every node has a `type` and a `range`, and every number, including offsets, is a string. `JSON.stringify(typemark, null, 2) + "\n"` gives the core's JSON output byte for byte. Bytes are passed to the core unchanged, so a byte order mark or invalid UTF-8 is reported as the spec says; a string is encoded as UTF-8.

`SPEC_VERSION` is the version of the specification that the shipped core implements, such as `"1.0.0-draft"` (spec section 1.4). It is versioned separately from the package; `npx typemark --version` prints both, as the Rust command does.

`parseFile` and `htmlFile` throw the Node.js error (such as `ENOENT`) when the file cannot be read, and a `RootError` when the root cannot be read, is not a directory, or does not contain the file.

## Types

The package declares a type for every node of [`spec/tree.schema.json`](../../spec/tree.schema.json), generated from the schema and checked against it in the tests. Unions are discriminated by `type`, so a `switch` over `node.type` is exhaustive:

```ts
import type { Node, Diagnostic, DiagnosticCode } from "typemark";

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

Besides one type per node (`Document`, `Section`, `Paragraph`, `Text`, `Image`, ...), there are `Typemark`, `Node` and `NodeType`, the `Block` and `Inline` unions, `Range`, `Diagnostic`, and `DiagnosticCode`, the union of the codes in [`spec/diagnostics.json`](../../spec/diagnostics.json). `Layout` and `List` are unions too: a grid layout has string `columns` and `rows` and a row or column layout has `null`; an ordered list has a string `start` and a bullet list `null`. Constraints TypeScript cannot express, such as the digit pattern of offsets, are in the doc comments.

## Environments

- **Node.js 22 or later.** The WebAssembly module is compiled when the package is imported.
- **Browsers**, through the `browser` export condition, and bundlers that understand `new URL("./typemark.wasm", import.meta.url)` and top-level `await`. The module is fetched when the package is imported; after that `parse`, `html` and `isValid` are synchronous. There is no file system: `parseFile` and `htmlFile` throw.

## Command line

`npx typemark` runs `check`, `json` and `html` exactly as the Rust [`typemark` command](../../crates/typemark-cli/README.md) does: the same arguments, standard output, standard error lines and exit status (0 valid, 1 the document has an error, 2 usage or I/O error).

```sh
npx typemark check notes.tmd
npx typemark json --no-file-system notes.tmd
npx typemark html --root docs docs/guide/notes.tmd > notes.html
```

`-h`, `--help`, `-V` and `--version` work where they work in the Rust command: alone, or anywhere after a command, read from left to right so that an earlier error wins.

The differences:

- `typemark lsp` is not available, because the language server is part of the Rust command. Its arguments are read as the Rust command reads them: `--version` prints the version, an unknown option or argument is the same usage error, and `--help` prints this package's lsp help, which says that the server is not available. Where the Rust command would start the server, this one exits 2 with a message saying so.
- Node.js reads command-line arguments as UTF-8. A `--root=<DIR>` value that is not UTF-8 gives the Rust command's usage error, but another path that is not UTF-8 cannot be opened.
- An operating system error is described in Node.js's words where they differ from the C library's (for example `Illegal operation on a directory (os error 21)` instead of `Is a directory (os error 21)`).

## Building from source

From this directory, with Node.js 22 or later, and a Rust toolchain with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`):

```sh
npm ci
npm run build   # dist/: crates/typemark-wasm with cargo, then src/ with tsc
npm run check   # type-check the sources, the tests and the scripts (strict)
npm test        # build, then run the tests
npm run generate  # regenerate src/tree.ts after changing the spec
```

The tests run every conformance fixture of [`tests/conformance`](../../tests/conformance/README.md) through the public API and through `npx typemark`, and compare `npx typemark` with the Rust binary (built with cargo, or the one named by `TYPEMARK_BIN`). They also check that `src/tree.ts` is what the generator makes from the spec, that the shipped declarations have exactly the schema's nodes and members, that every fixture's tree type-checks as a `Typemark`, that the browser entry works without Node.js, and what `npm pack` would publish. `dist/` and `build/` are build output and stay out of Git.
