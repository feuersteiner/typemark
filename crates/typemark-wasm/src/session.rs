//! Everything the WebAssembly module does, in safe Rust: run the core on one
//! input, keep the parsed document, and render what the host asks for.
//!
//! The host (the JavaScript glue of the npm package) writes the input into a
//! buffer this module owns, calls [`parse`], then [`render`]s the JSON
//! output, the HTML or the diagnostic report one at a time and reads each
//! back from this module's memory through [`output`]. Nothing is rendered
//! that the host does not ask for; `npx typemark check` asks only for the
//! report, as the Rust command builds no JSON for `check`. No reference into
//! the state is held while the core runs, so the host's file system callback
//! cannot observe a borrowed state.

#![forbid(unsafe_code)]

use std::cell::RefCell;
use std::fmt::Write;

use typemark::{FileSystem, LineIndex, Options, Parsed, References};

/// The separator between path segments in the bytes that cross the module
/// boundary: the directory given by the host and the paths passed to its
/// file system callback. No segment can contain U+0000: the core rejects it
/// in references (REF-2) and file systems reject it in names.
pub const SEPARATOR: char = '\0';

/// Parses `source`. With a `directory` (the source file's directory relative
/// to the root, as segments joined by [`SEPARATOR`], empty for the root
/// itself), relative references are checked against `files`; without one
/// they are not (REF-4).
pub fn parse_source(source: &[u8], directory: Option<&str>, files: &dyn FileSystem) -> Parsed {
    let segments: Option<Vec<String>> = directory.map(|d| split(d).map(String::from).collect());
    let options = match &segments {
        None => Options::default(),
        Some(directory) => Options {
            references: References::Checked { directory, files },
        },
    };
    typemark::parse(source, &options)
}

/// What [`render`] produces.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rendering {
    /// The JSON output (spec section 15).
    Json,
    /// The HTML (spec section 17), only for a valid document.
    Html,
    /// The diagnostic report of [`report`].
    Report,
}

impl Rendering {
    /// The rendering with the host's number: 0, 1 or 2.
    pub fn from_number(n: u32) -> Option<Rendering> {
        match n {
            0 => Some(Rendering::Json),
            1 => Some(Rendering::Html),
            2 => Some(Rendering::Report),
            _ => None,
        }
    }
}

/// Renders a parsed document; `None` for the HTML of an invalid document.
pub fn rendering(parsed: &Parsed, what: Rendering) -> Option<String> {
    match what {
        Rendering::Json => Some(parsed.to_json()),
        Rendering::Html => parsed.to_html(),
        Rendering::Report => Some(report(parsed)),
    }
}

/// The diagnostics as the `typemark` command prints them, one line each,
/// without the leading `PATH:` that only the host knows:
/// `LINE:COLUMN: SEVERITY: CODE: MESSAGE` and LF, in the core's order.
pub fn report(parsed: &Parsed) -> String {
    let index = parsed.line_index();
    let mut positions = Positions::new(&parsed.source, &index);
    let mut out = String::new();
    for d in &parsed.diagnostics {
        let (line, column) = positions.at(d.range.start);
        // Writing to a String cannot fail.
        let _ = writeln!(
            out,
            "{line}:{column}: {}: {}: {}",
            d.severity.as_str(),
            d.code.as_str(),
            d.message
        );
    }
    out
}

/// The segments of a path joined by [`SEPARATOR`]. The empty string has none.
pub fn split(path: &str) -> impl Iterator<Item = &str> {
    path.split(SEPARATOR).filter(|_| !path.is_empty())
}

/// The segments joined by [`SEPARATOR`], for the host.
pub fn join(path: &[&str]) -> String {
    path.join(&SEPARATOR.to_string())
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

/// [`position`] for offsets in increasing order (the diagnostics' order), in
/// time linear in the text: within a line, the column grows by the characters
/// since the previous offset instead of being counted from the line's start
/// again, so many diagnostics on one long line stay linear. The result is
/// always [`position`]'s; an offset that goes backwards or to another line is
/// computed afresh with it.
pub struct Positions<'a> {
    source: &'a str,
    index: &'a LineIndex<'a>,
    /// The previous offset, its 1-based line and column, and where the next
    /// line starts (`None` when the line runs to the end of the text).
    last: Option<(usize, usize, usize, Option<usize>)>,
}

impl<'a> Positions<'a> {
    /// Positions in `source`, whose line index is `index`.
    pub fn new(source: &'a str, index: &'a LineIndex<'a>) -> Positions<'a> {
        Positions {
            source,
            index,
            last: None,
        }
    }

    /// The 1-based line and column of `offset`, as [`position`] gives them.
    pub fn at(&mut self, offset: usize) -> (usize, usize) {
        let mut offset = offset.min(self.source.len());
        while !self.source.is_char_boundary(offset) {
            offset -= 1;
        }
        if let Some((last, line, column, next)) = self.last {
            if offset >= last && next.is_none_or(|next| offset < next) {
                let column = column + self.source[last..offset].chars().count();
                self.last = Some((offset, line, column, next));
                return (line, column);
            }
        }
        let (line, column) = position(self.source, self.index, offset);
        let next = self.index.line_range(line - 1).and_then(|(_, end)| {
            match &self.source.as_bytes()[end..] {
                [b'\r', b'\n', ..] => Some(end + 2),
                [b'\r' | b'\n', ..] => Some(end + 1),
                _ => None,
            }
        });
        self.last = Some((offset, line, column, next));
        (line, column)
    }
}

/// What [`parse`] returns when the lengths it is given do not fit the input
/// buffer.
pub const BAD_LENGTHS: u32 = u32::MAX;
/// What [`parse`] returns for a valid document; 0 for an invalid one.
pub const VALID: u32 = 1;

/// The module's state between calls from the host.
#[derive(Default)]
struct State {
    /// The bytes the host writes before calling [`parse`]: the source, then
    /// the directory.
    input: Vec<u8>,
    /// The last parsed document.
    parsed: Option<Parsed>,
    /// The last rendering.
    output: String,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

/// Releases everything, then makes the input buffer `len` bytes long, zeroed,
/// and returns where it starts, for the host to write the source and the
/// directory into. Returns a null pointer, without trapping, when the memory
/// cannot be had.
pub fn input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|state| {
        *state = State::default();
        if state.input.try_reserve_exact(len).is_err() {
            return std::ptr::null_mut();
        }
        state.input.resize(len, 0);
        state.input.as_mut_ptr()
    })
}

/// Parses the input buffer: its first `source_len` bytes are the source, the
/// next `directory_len` bytes the directory when `checked` is not 0. The
/// buffer is released and the document kept for [`render`]. Returns
/// [`VALID`] or 0, or [`BAD_LENGTHS`].
pub fn parse(source_len: usize, directory_len: usize, checked: u32, files: &dyn FileSystem) -> u32 {
    // Take the input out of the state, so that nothing is borrowed while the
    // core calls the host's file system.
    let input = STATE.with_borrow_mut(|state| {
        state.parsed = None;
        state.output = String::new();
        std::mem::take(&mut state.input)
    });
    let Some(end) = source_len.checked_add(directory_len) else {
        return BAD_LENGTHS;
    };
    let (Some(source), Some(directory)) = (input.get(..source_len), input.get(source_len..end))
    else {
        return BAD_LENGTHS;
    };
    let directory = String::from_utf8_lossy(directory).into_owned();
    let parsed = parse_source(source, (checked != 0).then_some(&*directory), files);
    drop(input);
    let valid = parsed.is_valid();
    STATE.with_borrow_mut(|state| state.parsed = Some(parsed));
    if valid {
        VALID
    } else {
        0
    }
}

/// Renders the last parsed document (0 the JSON output, 1 the HTML, 2 the
/// report) into the output, replacing the previous rendering. Returns 1 when
/// there is something to read, 0 when there is not: the HTML of an invalid
/// document, an unknown rendering, or no parsed document.
pub fn render(what: u32) -> u32 {
    STATE.with_borrow_mut(|state| {
        state.output = String::new();
        let rendered = match (Rendering::from_number(what), &state.parsed) {
            (Some(what), Some(parsed)) => rendering(parsed, what),
            _ => None,
        };
        match rendered {
            Some(text) => {
                state.output = text;
                1
            }
            None => 0,
        }
    })
}

/// Where the last rendering starts and how many bytes it has.
pub fn output() -> (*const u8, usize) {
    STATE.with_borrow(|state| (state.output.as_ptr(), state.output.len()))
}

/// Releases the input, the document and the rendering.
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
    fn renderings_are_the_core_outputs() {
        let source = b"# Title\n\nSee [the guide](docs/guide.pdf).\n";
        let checked = |path: &[&str]| path == ["notes", "docs", "guide.pdf"];
        let parsed = parse_source(source, Some("notes"), &checked);
        let directory = vec!["notes".to_string()];
        let core = typemark::parse(
            source,
            &Options {
                references: References::Checked {
                    directory: &directory,
                    files: &checked,
                },
            },
        );
        assert_eq!(rendering(&parsed, Rendering::Json), Some(core.to_json()));
        assert_eq!(rendering(&parsed, Rendering::Html), core.to_html());
        assert_eq!(rendering(&parsed, Rendering::Report).as_deref(), Some(""));

        let missing = parse_source(source, Some(""), &none);
        assert!(!missing.is_valid());
        assert_eq!(rendering(&missing, Rendering::Html), None);
        assert_eq!(
            report(&missing),
            "3:5: error: reference-not-found: Referenced file does not exist.\n"
        );

        let unchecked = parse_source(source, None, &none);
        assert!(unchecked.is_valid());
        assert!(report(&unchecked).starts_with("1:1: warning: reference-check-incomplete: "));
    }

    #[test]
    fn reports_count_lines_and_characters() {
        // The image is on line 3 after a CRLF and a CR; the column counts the
        // two-byte `é` and the tab as one character each.
        let source = "# T\r\n\r\u{e9}\t![x](http://a)\n".as_bytes();
        let parsed = parse_source(source, None, &none);
        assert!(report(&parsed).starts_with("3:3: error: unsupported-scheme: "));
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
    fn running_positions_are_the_positions() {
        let texts = [
            "a\r\nb\rc\nd\t\u{e9}\u{1f600}x",
            "ab\n\u{e9}",
            "",
            "\r\n\r\n",
            "x\n",
            "no line ending at all, quite long \u{e9}\u{e9}\u{e9}",
        ];
        for text in texts {
            let index = LineIndex::new(text);
            // Every offset in order, each twice, past the end too.
            let mut running = Positions::new(text, &index);
            for offset in 0..text.len() + 3 {
                for _ in 0..2 {
                    assert_eq!(
                        running.at(offset),
                        position(text, &index, offset),
                        "{text:?} at {offset}"
                    );
                }
            }
            // Backwards and jumping between lines.
            let mut running = Positions::new(text, &index);
            for offset in (0..text.len() + 2).rev().chain([0, text.len(), 1, 3]) {
                assert_eq!(
                    running.at(offset),
                    position(text, &index, offset),
                    "{text:?} at {offset}"
                );
            }
        }
    }

    #[test]
    fn many_diagnostics_on_one_line_are_reported_like_the_command() {
        // Every `<b>` is raw HTML: thousands of diagnostics on one line.
        let source = format!("# T\n\n{}\n", "x <b> ".repeat(5_000));
        let parsed = parse_source(source.as_bytes(), None, &none);
        assert_eq!(parsed.diagnostics.len(), 5_000);
        let index = parsed.line_index();
        let expected: String = parsed
            .diagnostics
            .iter()
            .map(|d| {
                let (line, column) = position(&parsed.source, &index, d.range.start);
                format!(
                    "{line}:{column}: {}: {}: {}\n",
                    d.severity.as_str(),
                    d.code.as_str(),
                    d.message
                )
            })
            .collect();
        assert_eq!(report(&parsed), expected);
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
        assert_eq!(parse(source.len(), directory.len(), 1, &files), VALID);
        assert_eq!(seen.borrow().as_slice(), ["a\0b\0images\0a.png"]);
        let expected = parse_source(source, Some("a\0b"), &|_: &[&str]| true);
        assert_eq!(render(0), 1);
        assert_eq!(output().1, expected.to_json().len());
        assert_eq!(render(1), 1);
        assert_eq!(output().1, expected.to_html().map_or(0, |h| h.len()));
        assert_eq!(render(2), 1);
        assert_eq!(output().1, 0);
        assert_eq!(render(3), 0);
        clear();
        assert_eq!(render(0), 0, "nothing is parsed after clear");
        assert_eq!(parse(5, 0, 0, &files), BAD_LENGTHS);
        assert_eq!(parse(usize::MAX, 1, 0, &files), BAD_LENGTHS);
    }

    #[test]
    fn input_that_cannot_be_allocated_is_a_null_pointer() {
        assert!(input(usize::MAX).is_null());
        assert!(!input(4).is_null());
        clear();
    }
}
