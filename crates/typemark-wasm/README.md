# typemark-wasm

The [`typemark`](../typemark) core compiled to WebAssembly for the [`typemark` npm package](../../packages/typemark). It has no parsing, validation or output of its own: it calls `typemark::parse`, `Parsed::to_json`, `Parsed::to_html` and the core's `LineIndex`, and hands the results to JavaScript.

The module speaks a small C ABI of 32-bit integers and pointers into its own memory, so no binding generator or JavaScript dependency is needed; the package's glue is [`packages/typemark/src/wasm.ts`](../../packages/typemark/src/wasm.ts). All the logic is in safe Rust (`src/session.rs` forbids unsafe code); `src/ffi.rs`, compiled only for WebAssembly, holds the import declaration and the exports, the only places that need `unsafe`.

## Interface

Import, which the host provides:

| Import | Meaning |
| --- | --- |
| `typemark.exists(path, len) -> u32` | 1 if the root-relative path at `path` (UTF-8, `len` bytes, segments separated by U+0000, empty for the root) names an existing file or directory, else 0. Called during `typemark_parse` for each relative reference (spec REF-4). It must only read that memory. |

Exports:

| Export | Meaning |
| --- | --- |
| `memory` | The module's memory. Views of it must be taken again after each call, as it can grow. |
| `typemark_input(len) -> ptr` | Makes the input buffer `len` bytes long and returns where it starts. The host writes the source bytes there, followed by the directory. |
| `typemark_parse(source_len, directory_len, checked) -> flags` | Parses the input. With `checked` not 0, the `directory_len` bytes after the source are the source file's directory relative to the root (segments separated by U+0000, empty for the root itself) and references are checked through `typemark.exists`; with 0, they are not and a `reference-check-incomplete` warning appears when it matters. Returns 1 (valid) + 2 (has HTML), or `0xFFFFFFFF` if the lengths do not fit the buffer. |
| `typemark_json_ptr()`, `typemark_json_len()` | The JSON output (spec section 15), UTF-8. |
| `typemark_html_ptr()`, `typemark_html_len()` | The HTML (spec section 17), UTF-8; empty when there is none. |
| `typemark_positions_ptr()`, `typemark_positions_len()` | Little-endian `u32` pairs, one per diagnostic in order: the 1-based line and column of its start, as the `typemark` command prints them (lines end at LF, CR or CRLF; columns count Unicode scalar values; a position on the LF of a CRLF is one column after its CR; offsets past the end or inside a character are clamped). `len` counts `u32` values. |
| `typemark_clear()` | Releases the outputs. |

Calls are synchronous and must not be nested; the module keeps the outputs of one parse at a time.

## Build and checks

From the repository root:

```sh
rustup target add wasm32-unknown-unknown
cargo build -p typemark-wasm --profile wasm --target wasm32-unknown-unknown   # target/wasm32-unknown-unknown/wasm/typemark_wasm.wasm
cargo test -p typemark-wasm                                                   # the session logic, on the host
cargo clippy -p typemark-wasm --target wasm32-unknown-unknown -- -D warnings  # the exports too
```

The `wasm` profile in the workspace's `Cargo.toml` is the release profile with link-time optimisation and stripped symbols. `npm run build` in `packages/typemark` runs the build and copies the module to `dist/typemark.wasm`; the package's tests run every conformance fixture through it.
