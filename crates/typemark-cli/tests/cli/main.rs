//! Integration tests that run the built `typemark` binary: every conformance
//! fixture through `json`, `html` and `check`, the reference root, and usage
//! and I/O errors.

mod conformance;
mod lsp;
mod root;
mod support;
mod usage;
