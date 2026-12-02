//! The Typemark language server: diagnostics, completion and quick fixes for
//! Typemark (`.tmd`) documents over the Language Server Protocol, on a
//! message stream such as standard input and output. The `typemark lsp`
//! command runs it.
//!
//! All syntax knowledge comes from the `typemark` core: diagnostics are the
//! core's, and completion and quick fixes read the core's tree and its
//! editor queries. See `README.md` for the capabilities.

#![forbid(unsafe_code)]
#![warn(missing_docs)]

mod actions;
mod completion;
mod document;
mod position;
mod protocol;
pub mod root;
mod server;
mod uri;

pub use actions::QUICK_FIXES;
pub use server::{serve, Exit};
