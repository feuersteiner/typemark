# typemark

The Typemark core: one hand-written parser and validator for Typemark (`.tmd`) documents, with the JSON and HTML output that [`spec/typemark.md`](../../spec/typemark.md) defines. The CLI, the language server and the WASM build all use this crate; it has no dependencies and does no I/O.

```rust
let parsed = typemark::parse(b"# Title\n\nHello *world*.\n", &typemark::Options::default());
let json = parsed.to_json(); // the tree and every diagnostic
let html = parsed.to_html(); // None when the document has an error
```

`typemark::SPEC_VERSION` is the version of the specification that the crate implements (spec section 1.4), which is versioned separately from the crate.

Relative references are checked against a root through the `FileSystem` trait passed in `References::Checked`; with `References::Unchecked` they are not, and a `reference-check-incomplete` warning says so.

`LineIndex` converts byte offsets to lines and UTF-16 columns. For editor tools such as the language server, the crate also answers questions about a parsed document without changing parsing or output: `Document::sections_at` gives the sections around an offset with their role (spec 6.1) and governing schema, `Property::name_range` and `Property::colon` locate a property line's parts (PROP-3), and `schema_outline` reads a schema value that is still being typed and says whether a position holds a field type, a rule, or a new declaration (SCH-2).

## Checks

From the repository root:

```sh
cargo test -p typemark   # conformance fixtures, CommonMark examples, no-panic tests
cargo build -p typemark --target wasm32-unknown-unknown
```

Fuzzing needs a nightly toolchain and [cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz). From `crates/typemark`, seeded with the conformance fixtures:

```sh
mkdir -p fuzz/corpus/seed fuzz/corpus/parse fuzz/corpus/references
cp ../../tests/conformance/fixtures/*.tmd fuzz/corpus/seed/
cargo +nightly fuzz run -O parse fuzz/corpus/parse fuzz/corpus/seed -- -dict=fuzz/typemark.dict -max_total_time=600
cargo +nightly fuzz run -O references fuzz/corpus/references fuzz/corpus/seed -- -dict=fuzz/typemark.dict -max_total_time=600
```

The block and inline parsers follow the parsing strategy in the appendix of the CommonMark spec, in the shape of its reference implementation [commonmark.js](https://github.com/commonmark/commonmark.js).
