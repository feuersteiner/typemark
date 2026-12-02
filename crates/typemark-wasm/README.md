# typemark-wasm

The [`typemark`](../typemark) core compiled to WebAssembly for the [`typemark` npm package](../../packages/typemark). It has no parsing, validation or output of its own: it calls `typemark::parse`, `Parsed::is_valid`, `Parsed::to_json`, `Parsed::to_html` and the core's `LineIndex`, and hands the results to JavaScript. The one thing it formats is the diagnostic report of the `typemark` command (`LINE:COLUMN: SEVERITY: CODE: MESSAGE`), with the command's position rule, so that `npx typemark check` needs nothing from JavaScript but the path.

The module speaks a small C ABI of 32-bit integers and pointers into its own memory, so no binding generator or JavaScript dependency is needed; the package's glue is [`packages/typemark/src/wasm.ts`](../../packages/typemark/src/wasm.ts). The logic is in safe Rust (`src/session.rs` forbids unsafe code); `src/ffi.rs`, compiled only for WebAssembly, holds the import declaration and the exports, the only places that need `unsafe`.

## Interface

Import, which the host provides:

| Import | Meaning |
| --- | --- |
| `typemark.exists(path, len) -> u32` | 1 if the root-relative path at `path` (UTF-8, `len` bytes, segments separated by U+0000, empty for the root) names an existing file or directory, else 0. Called during `typemark_parse` for each relative reference (spec REF-4). It must only read that memory, must not call the module, and must not throw. |

Exports:

| Export | Meaning |
| --- | --- |
| `memory` | The module's memory. Views of it must be taken again after each call, as it can grow. |
| `typemark_input(len) -> ptr` | Releases everything held, makes the input buffer `len` bytes long and returns where it starts, or 0 when the memory cannot be had. The host writes the source bytes there, followed by the directory. |
| `typemark_parse(source_len, directory_len, checked) -> u32` | Parses the input and keeps the document. With `checked` not 0, the `directory_len` bytes after the source are the source file's directory relative to the root (segments separated by U+0000, empty for the root itself) and references are checked through `typemark.exists`; with 0, they are not and a `reference-check-incomplete` warning appears when it matters. Returns 1 for a valid document, 0 for an invalid one, or `0xFFFFFFFF` if the lengths do not fit the buffer. |
| `typemark_render(what) -> u32` | Renders the kept document: 0 the JSON output (spec section 15), 1 the HTML (spec section 17), 2 the diagnostic report, one line per diagnostic, `LINE:COLUMN: SEVERITY: CODE: MESSAGE` and LF, as the `typemark` command prints after its `PATH:`. Returns 1, or 0 when there is nothing to render (the HTML of an invalid document). Only what is asked for is rendered. |
| `typemark_output_ptr()`, `typemark_output_len()` | The last rendering, UTF-8. |
| `typemark_clear()` | Releases the input, the document and the rendering. |

Calls are synchronous and must not be nested. The module traps when it runs out of memory (it is built with `panic = "abort"`); after a trap the host must not use the instance again. The package's glue drops it and makes a new one.

## Build and checks

From the repository root:

```sh
rustup target add wasm32-unknown-unknown
cargo build -p typemark-wasm --profile wasm --target wasm32-unknown-unknown   # target/wasm32-unknown-unknown/wasm/typemark_wasm.wasm
cargo test -p typemark-wasm                                                   # the session logic, on the host
cargo clippy -p typemark-wasm --target wasm32-unknown-unknown -- -D warnings  # the exports too
```

The `wasm` profile in the workspace's `Cargo.toml` is the release profile with link-time optimisation and stripped symbols. `npm run build` in `packages/typemark` runs the build and copies the module to `dist/typemark.wasm`; the package's tests run every conformance fixture through it.
