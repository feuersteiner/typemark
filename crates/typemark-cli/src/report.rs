//! Diagnostics for humans: one line per diagnostic,
//! `PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE`.

use typemark::{LineIndex, Parsed};

/// Formats every diagnostic, in the core's order, each line ending in LF.
/// The position is the start of the diagnostic's range, as [`position`]
/// counts it.
pub(crate) fn diagnostics(label: &str, parsed: &Parsed) -> String {
    let index = parsed.line_index();
    let mut out = String::new();
    for d in &parsed.diagnostics {
        let (line, column) = position(&parsed.source, &index, d.range.start);
        out.push_str(&format!(
            "{label}:{line}:{column}: {}: {}: {}\n",
            d.severity.as_str(),
            d.code.as_str(),
            d.message
        ));
    }
    out
}

/// The 1-based line and column of a byte offset in the source text.
///
/// Lines end at LF, CR, or CRLF (ENC-3). Columns count Unicode scalar values
/// from the start of the line, so a tab and a multi-byte character each count
/// one. An offset on the LF of a CRLF is on the line the CRLF ends, one column
/// after its CR. An offset past the end of the text counts as the end, and one
/// inside a character as that character's start, so no range can make this
/// fail.
fn position(source: &str, index: &LineIndex<'_>, offset: usize) -> (usize, usize) {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn at(source: &str, offset: usize) -> (usize, usize) {
        position(source, &LineIndex::new(source), offset)
    }

    #[test]
    fn lines_and_columns() {
        let source = "a\r\nb\rc\nd\té😀x";
        assert_eq!(at(source, 0), (1, 1));
        assert_eq!(at(source, 1), (1, 2), "the CR of a CRLF");
        assert_eq!(at(source, 2), (1, 3), "the LF of a CRLF");
        assert_eq!(at(source, 3), (2, 1));
        assert_eq!(at(source, 5), (3, 1), "after a lone CR");
        assert_eq!(at(source, 7), (4, 1), "after a lone LF");
        // `d`, a tab, `é` (2 bytes) and `😀` (4 bytes) count one column each.
        assert_eq!(at(source, 15), (4, 5));
    }

    #[test]
    fn bad_offsets_are_clamped() {
        let source = "ab\né";
        assert_eq!(at(source, 4), (2, 1), "inside `é`");
        assert_eq!(at(source, 5), (2, 2), "the end");
        assert_eq!(at(source, 99), (2, 2), "past the end");
        assert_eq!(at("", 3), (1, 1));
    }
}
