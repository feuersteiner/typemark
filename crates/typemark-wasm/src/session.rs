//! Everything the WebAssembly module does, in safe Rust: run the core on one
//! input and keep its outputs until the host has read them.
//!
//! The host (the JavaScript glue of the npm package) writes the input into a
//! buffer this module owns, calls [`parse`], and reads the outputs back from
//! this module's memory through the pointers and lengths it is given. No
//! reference into the buffers is held while the core runs, so the host's file
//! system callback cannot observe a borrowed state.

#![forbid(unsafe_code)]

use std::cell::RefCell;

use typemark::{FileSystem, LineIndex, Options, Parsed, References};

/// The separator between path segments in the bytes that cross the module
/// boundary: the directory given by the host and the paths passed to its
/// file system callback. No segment can contain U+0000: the core rejects it
/// in references (REF-2) and file systems reject it in names.
pub const SEPARATOR: char = '\0';

/// The outputs of one parse.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Output {
    /// Whether the document is valid: it has no error (spec section 16).
    pub valid: bool,
    /// The JSON output (spec section 15).
    pub json: String,
    /// The HTML (spec section 17), present exactly when the document is valid.
    pub html: Option<String>,
    /// The position of each diagnostic's start, in the diagnostics' order, as
    /// pairs of a line and a column, both counted from 1. Lines end at LF, CR
    /// or CRLF (ENC-3); columns count Unicode scalar values of the source text.
    /// This is the position the `typemark` command prints.
    pub positions: Vec<u32>,
}

/// Parses `source` and collects every output. With a `directory` (the source
/// file's directory relative to the root, as segments joined by
/// [`SEPARATOR`], empty for the root itself), relative references are checked
/// against `files`; without one they are not (REF-4).
pub fn process(source: &[u8], directory: Option<&str>, files: &dyn FileSystem) -> Output {
    let segments: Option<Vec<String>> = directory.map(|d| split(d).map(String::from).collect());
    let options = match &segments {
        None => Options::default(),
        Some(directory) => Options {
            references: References::Checked { directory, files },
        },
    };
    let parsed = typemark::parse(source, &options);
    Output {
        valid: parsed.is_valid(),
        json: parsed.to_json(),
        html: parsed.to_html(),
        positions: positions(&parsed),
    }
}

/// The segments of a path joined by [`SEPARATOR`]. The empty string has none.
pub fn split(path: &str) -> impl Iterator<Item = &str> {
    path.split(SEPARATOR).filter(|_| !path.is_empty())
}

/// The segments joined by [`SEPARATOR`], for the host.
pub fn join(path: &[&str]) -> String {
    path.join(&SEPARATOR.to_string())
}

/// The 1-based line and column of each diagnostic's start, as [`position`]
/// counts them.
fn positions(parsed: &Parsed) -> Vec<u32> {
    let index = parsed.line_index();
    let mut out = Vec::with_capacity(parsed.diagnostics.len() * 2);
    for diagnostic in &parsed.diagnostics {
        let (line, column) = position(&parsed.source, &index, diagnostic.range.start);
        out.push(saturate(line));
        out.push(saturate(column));
    }
    out
}

/// The 1-based line and column of a byte offset in the source text, exactly
/// as the `typemark` command prints them (`crates/typemark-cli/src/report.rs`).
///
/// The line comes from the core's [`LineIndex`]: lines end at LF, CR, or CRLF
/// (ENC-3). Columns count Unicode scalar values from the start of the line,
/// so a tab and a multi-byte character each count one. An offset on the LF of
/// a CRLF is on the line the CRLF ends, one column after its CR. An offset
/// past the end of the text counts as the end, and one inside a character as
/// that character's start, so no range can make this fail.
pub fn position(source: &str, index: &LineIndex<'_>, offset: usize) -> (usize, usize) {
    let mut offset = offset.min(source.len());
    while !source.is_char_boundary(offset) {
        offset -= 1;
    }
    let line = index.position(offset).line;
    let start = index
        .line_range(line)
        .map_or(0, |(start, _)| start)
        .min(offset);
    let column = source.get(start..offset).map_or(0, |s| s.chars().count());
    (line + 1, column + 1)
}

fn saturate(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// What [`parse`] returns when the lengths it is given do not fit the input
/// buffer. Every other result is a combination of [`VALID`] and [`HAS_HTML`].
pub const BAD_LENGTHS: u32 = u32::MAX;
/// Set in [`parse`]'s result when the document is valid.
pub const VALID: u32 = 1;
/// Set in [`parse`]'s result when there is HTML.
pub const HAS_HTML: u32 = 2;

/// The module's state between calls from the host.
#[derive(Default)]
struct State {
    /// The bytes the host writes before calling [`parse`]: the source, then
    /// the directory.
    input: Vec<u8>,
    /// The outputs of the last parse.
    output: Output,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

/// Makes the input buffer `len` bytes long, zeroed, and returns where it
/// starts, for the host to write the source and the directory into.
pub fn input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|state| {
        state.input.clear();
        state.input.resize(len, 0);
        state.input.as_mut_ptr()
    })
}

/// Parses the input buffer: its first `source_len` bytes are the source, the
/// next `directory_len` bytes the directory when `checked` is not 0. The
/// buffer is released and the outputs kept for [`json`], [`html`] and
/// [`positions_of_diagnostics`]. Returns [`VALID`] and [`HAS_HTML`] flags, or
/// [`BAD_LENGTHS`].
pub fn parse(source_len: usize, directory_len: usize, checked: u32, files: &dyn FileSystem) -> u32 {
    // Take the input out of the state, so that nothing is borrowed while the
    // core calls the host's file system.
    let input = STATE.with_borrow_mut(|state| {
        state.output = Output::default();
        std::mem::take(&mut state.input)
    });
    let Some(end) = source_len.checked_add(directory_len) else {
        return BAD_LENGTHS;
    };
    let (Some(source), Some(directory)) = (input.get(..source_len), input.get(source_len..end))
    else {
        return BAD_LENGTHS;
    };
    let directory = String::from_utf8_lossy(directory);
    let output = process(source, (checked != 0).then_some(&*directory), files);
    let flags =
        if output.valid { VALID } else { 0 } | if output.html.is_some() { HAS_HTML } else { 0 };
    STATE.with_borrow_mut(|state| state.output = output);
    flags
}

/// Where the last JSON output starts and how many bytes it has.
pub fn json() -> (*const u8, usize) {
    STATE.with_borrow(|state| (state.output.json.as_ptr(), state.output.json.len()))
}

/// Where the last HTML starts and how many bytes it has; empty when there is
/// none.
pub fn html() -> (*const u8, usize) {
    STATE.with_borrow(|state| {
        let html = state.output.html.as_deref().unwrap_or("");
        (html.as_ptr(), html.len())
    })
}

/// Where the last diagnostic positions start and how many `u32` values there
/// are (two per diagnostic).
pub fn positions_of_diagnostics() -> (*const u32, usize) {
    STATE.with_borrow(|state| {
        (
            state.output.positions.as_ptr(),
            state.output.positions.len(),
        )
    })
}

/// Releases the outputs of the last parse.
pub fn clear() {
    STATE.with_borrow_mut(|state| *state = State::default());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn none(_: &[&str]) -> bool {
        false
    }

    #[test]
    fn splits_and_joins_paths() {
        assert_eq!(split("").count(), 0);
        assert_eq!(split("a").collect::<Vec<_>>(), ["a"]);
        assert_eq!(split("a\0b c").collect::<Vec<_>>(), ["a", "b c"]);
        assert_eq!(join(&[]), "");
        assert_eq!(join(&["images", "site plan.png"]), "images\0site plan.png");
    }

    #[test]
    fn outputs_are_the_core_outputs() {
        let source = b"# Title\n\nSee [the guide](docs/guide.pdf).\n";
        let checked = |path: &[&str]| path == ["notes", "docs", "guide.pdf"];
        let output = process(source, Some("notes"), &checked);
        let core_files = |path: &[&str]| path == ["notes", "docs", "guide.pdf"];
        let directory = vec!["notes".to_string()];
        let parsed = typemark::parse(
            source,
            &Options {
                references: References::Checked {
                    directory: &directory,
                    files: &core_files,
                },
            },
        );
        assert!(output.valid);
        assert_eq!(output.json, parsed.to_json());
        assert_eq!(output.html, parsed.to_html());
        assert!(output.positions.is_empty());

        let missing = process(source, Some(""), &none);
        assert!(!missing.valid);
        assert!(missing.html.is_none());
        assert!(missing.json.contains("reference-not-found"));

        let unchecked = process(source, None, &none);
        assert!(unchecked.valid);
        assert!(unchecked.json.contains("reference-check-incomplete"));
        assert_eq!(unchecked.positions, [1, 1]);
    }

    #[test]
    fn positions_count_lines_and_characters() {
        // The image is on line 3 after a CRLF and a CR; the column counts the
        // two-byte `é` and the tab as one character each.
        let source = "# T\r\n\r\u{e9}\t![x](http://a)\n".as_bytes();
        let output = process(source, None, &none);
        assert_eq!(output.positions, [3, 3]);
    }

    fn at(source: &str, offset: usize) -> (usize, usize) {
        position(source, &LineIndex::new(source), offset)
    }

    // The cases of the `typemark` command's own test of its positions.
    #[test]
    fn positions_are_the_commands() {
        let source = "a\r\nb\rc\nd\t\u{e9}\u{1f600}x";
        assert_eq!(at(source, 0), (1, 1));
        assert_eq!(at(source, 1), (1, 2), "the CR of a CRLF");
        assert_eq!(at(source, 2), (1, 3), "the LF of a CRLF");
        assert_eq!(at(source, 3), (2, 1));
        assert_eq!(at(source, 5), (3, 1), "after a lone CR");
        assert_eq!(at(source, 7), (4, 1), "after a lone LF");
        assert_eq!(at(source, 15), (4, 5));
        let source = "ab\n\u{e9}";
        assert_eq!(at(source, 4), (2, 1), "inside the two-byte character");
        assert_eq!(at(source, 5), (2, 2), "the end");
        assert_eq!(at(source, 99), (2, 2), "past the end");
        assert_eq!(at("", 3), (1, 1));
    }

    #[test]
    fn the_state_survives_calls() {
        let source = b"# Title\n\n![x](images/a.png)\n";
        let directory = b"a\0b";
        let start = input(source.len() + directory.len());
        assert!(!start.is_null());
        STATE.with_borrow_mut(|state| {
            state.input[..source.len()].copy_from_slice(source);
            state.input[source.len()..].copy_from_slice(directory);
        });
        let seen = RefCell::new(Vec::new());
        let files = |path: &[&str]| {
            seen.borrow_mut().push(join(path));
            true
        };
        assert_eq!(
            parse(source.len(), directory.len(), 1, &files),
            VALID | HAS_HTML
        );
        assert_eq!(
            json().1,
            process(source, Some("a\0b"), &|_: &[&str]| true).json.len()
        );
        assert!(html().1 > 0);
        assert_eq!(positions_of_diagnostics().1, 0);
        assert_eq!(seen.borrow().as_slice(), ["a\0b\0images\0a.png"]);
        clear();
        assert_eq!(json().1, 0);
        assert_eq!(parse(5, 0, 0, &files), BAD_LENGTHS);
        assert_eq!(parse(usize::MAX, 1, 0, &files), BAD_LENGTHS);
    }
}
