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

#[cfg(test)]
mod tests {
    /// The README says the server depends only on the core and serde_json.
    #[test]
    fn depends_only_on_the_core_and_serde_json() {
        let manifest = include_str!("../Cargo.toml");
        let dependencies: Vec<&str> = manifest
            .split("[dependencies]")
            .nth(1)
            .unwrap()
            .split("\n[")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
            .map(|l| l.split('=').next().unwrap().trim())
            .collect();
        assert_eq!(dependencies, ["typemark", "serde_json"]);
        assert!(!manifest.contains("[dev-dependencies]"));
    }
}
