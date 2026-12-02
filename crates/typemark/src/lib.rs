//! The Typemark core: parser, validator, and JSON and HTML output for
//! Typemark (`.tmd`) documents, as `spec/typemark.md` specifies them.
//!
//! [`parse`] takes the bytes of a source file and always returns a
//! [`Parsed`] document: the source text, the typed tree with a source range
//! on every node, and every diagnostic, sorted. Nothing in parsing does I/O:
//! the file system that relative references are checked against is passed in
//! through [`References`].
//!
//! ```
//! let parsed = typemark::parse(b"# Notes\n@author: Ada\n\nHello *world*.\n", &typemark::Options::default());
//! // Without a file system no reference is checked, and there is none here.
//! assert!(parsed.diagnostics.is_empty());
//! assert_eq!(parsed.document.children.len(), 1);
//! let html = parsed.to_html().expect("valid documents have HTML");
//! assert!(html.contains("<em class=\"typemark-italic\">world</em>"));
//! ```

#![forbid(unsafe_code)]
#![warn(missing_docs)]

mod analyze;
mod blocks;
mod chars;
mod diagnostic;
mod grammar;
mod html;
mod inlines;
mod json;
mod lines;
mod query;
mod source;
mod sourcemap;
mod tables;
mod tree;

#[cfg(test)]
mod commonmark_tests;

pub use diagnostic::{Code, Diagnostic, Severity};
pub use lines::{LineIndex, Position};
pub use query::*;
pub use tree::*;

/// The version of the Typemark specification that this crate implements, as
/// `spec/typemark.md` states it (section 1.4). It is versioned separately
/// from this crate and the tools built on it.
pub const SPEC_VERSION: &str = "1.0.0-draft";

/// Access to the files under the root directory, for REF-4.
///
/// Paths are given as segments relative to the root, already percent-decoded
/// and resolved (no `.` or `..`, no empty segments). An empty path is the root
/// itself. Implementations decide how names compare (REF-4).
pub trait FileSystem {
    /// Whether the path names an existing file or directory.
    fn exists(&self, path: &[&str]) -> bool;
}

impl<F: Fn(&[&str]) -> bool> FileSystem for F {
    fn exists(&self, path: &[&str]) -> bool {
        self(path)
    }
}

/// How relative references are resolved (REF-3, REF-4).
#[derive(Clone, Copy, Default)]
pub enum References<'a> {
    /// No file system or no source path, as for a string in memory: REF-3 and
    /// REF-4 are skipped, and a `reference-check-incomplete` warning appears if
    /// any destination passed REF-2.
    #[default]
    Unchecked,
    /// Resolve against a root with a file system.
    Checked {
        /// The source file's directory, as path segments relative to the root
        /// (empty when the file is directly in the root). A source file
        /// outside its root is a usage error for the caller to report.
        directory: &'a [String],
        /// The files under the root.
        files: &'a dyn FileSystem,
    },
}

/// Options for [`parse`].
#[derive(Clone, Copy, Default)]
pub struct Options<'a> {
    /// How relative references are checked.
    pub references: References<'a>,
}

/// A parsed and validated document.
#[derive(Clone, Debug)]
pub struct Parsed {
    /// The source text (ENC-1): the input after byte order mark handling,
    /// UTF-8 decoding, and NUL replacement. Every range is a byte offset into it.
    pub source: String,
    /// The typed tree.
    pub document: Document,
    /// Every diagnostic, sorted as spec section 16 requires.
    pub diagnostics: Vec<Diagnostic>,
}

impl Parsed {
    /// Whether the document is valid: it has no diagnostic of severity error.
    pub fn is_valid(&self) -> bool {
        !self
            .diagnostics
            .iter()
            .any(|d| d.severity == Severity::Error)
    }

    /// The JSON output (spec section 15): the tree and the diagnostics,
    /// serialised byte for byte as the spec defines.
    pub fn to_json(&self) -> String {
        json::to_json(&self.document, &self.diagnostics)
    }

    /// The HTML of a valid document (spec section 17), or `None` when the
    /// document has an error: tools must refuse to export invalid documents.
    pub fn to_html(&self) -> Option<String> {
        self.is_valid().then(|| html::to_html(&self.document))
    }

    /// An index for converting between byte offsets and line/UTF-16 column
    /// positions in [`Parsed::source`].
    pub fn line_index(&self) -> LineIndex<'_> {
        LineIndex::new(&self.source)
    }
}

/// Parses and validates a source file given as bytes. Never fails: every
/// input yields a tree and its diagnostics.
pub fn parse(input: &[u8], options: &Options<'_>) -> Parsed {
    let decoded = source::decode(input);
    if decoded.unsupported {
        return Parsed {
            source: String::new(),
            document: Document {
                range: Range::new(0, 0),
                children: Vec::new(),
            },
            diagnostics: vec![Diagnostic::new(Code::UnsupportedEncoding, Range::new(0, 0))],
        };
    }
    let text = decoded.text;
    let lines = source::split_lines(&text);
    let diagnostics = decoded
        .invalid
        .iter()
        .map(|&i| Diagnostic::new(Code::InvalidUtf8, Range::new(i, i + '\u{FFFD}'.len_utf8())))
        .collect();
    let (document, mut diagnostics) =
        analyze::analyze(&text, &lines, &options.references, diagnostics);
    diagnostic::sort(&mut diagnostics);
    Parsed {
        source: text,
        document,
        diagnostics,
    }
}
