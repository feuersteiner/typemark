//! `typemark lsp`: the language server through the built binary, speaking
//! the protocol over standard input and output. One module per capability.

mod client;
mod command;
mod completion;
mod diagnostics;
mod lifecycle;
mod quick_fixes;
