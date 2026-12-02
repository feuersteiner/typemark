//! The Typemark core compiled to WebAssembly, for the `typemark` npm package
//! (`packages/typemark`). It has no parsing, validation or output of its own:
//! every result comes from [`typemark::parse`] and the core's JSON, HTML and
//! line index.
//!
//! The module speaks a small C ABI of integers and pointers into its own
//! memory (see `README.md`), so that the host needs no generated bindings:
//!
//! - it imports `typemark.exists(path, len) -> u32`, the host's file system
//!   for reference checking (REF-4);
//! - it exports `memory` and the `typemark_*` functions of [`ffi`].
//!
//! The logic is in [`session`], which forbids unsafe code and is tested on
//! the host. The exports are compiled only for WebAssembly.

pub mod session;

#[cfg(target_arch = "wasm32")]
mod ffi;
