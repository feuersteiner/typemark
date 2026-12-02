//! Positions: the editor's text and the core's source text, and protocol
//! positions (zero-based line and column) in the negotiated encoding.
//!
//! The editor's text and [`typemark::Parsed::source`] differ only where the
//! core decodes the input (ENC-1, ENC-2): a leading U+FEFF is removed and
//! every U+0000 becomes U+FFFD. Ranges from the core are mapped to the
//! editor's text first, then converted to lines and columns of that text.

use typemark::LineIndex;

/// How columns are counted (`PositionEncodingKind`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Encoding {
    /// UTF-8 code units (bytes).
    Utf8,
    /// UTF-16 code units, the protocol's default.
    Utf16,
    /// Unicode scalar values.
    Utf32,
}

impl Encoding {
    pub(crate) fn from_name(name: &str) -> Option<Encoding> {
        match name {
            "utf-8" => Some(Encoding::Utf8),
            "utf-16" => Some(Encoding::Utf16),
            "utf-32" => Some(Encoding::Utf32),
            _ => None,
        }
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Encoding::Utf8 => "utf-8",
            Encoding::Utf16 => "utf-16",
            Encoding::Utf32 => "utf-32",
        }
    }

    fn width(self, c: char) -> usize {
        match self {
            Encoding::Utf8 => c.len_utf8(),
            Encoding::Utf16 => c.len_utf16(),
            Encoding::Utf32 => 1,
        }
    }
}

/// A protocol position: zero-based line and column in the negotiated
/// encoding.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Position {
    pub(crate) line: usize,
    pub(crate) character: usize,
}

/// The lines of the editor's text. Lines end at LF, CR or CRLF, as both the
/// protocol and ENC-3 define them.
pub(crate) struct Lines<'a> {
    text: &'a str,
    index: LineIndex<'a>,
    encoding: Encoding,
}

impl<'a> Lines<'a> {
    pub(crate) fn new(text: &'a str, encoding: Encoding) -> Lines<'a> {
        Lines {
            text,
            index: LineIndex::new(text),
            encoding,
        }
    }

    /// The position of a byte offset of the text.
    pub(crate) fn position(&self, offset: usize) -> Position {
        let line = self.index.position(offset).line;
        let (start, _) = self.index.line_range(line).unwrap_or((0, 0));
        let mut end = offset.min(self.text.len());
        while !self.text.is_char_boundary(end) {
            end -= 1;
        }
        let character = self.text[start..end]
            .chars()
            .map(|c| self.encoding.width(c))
            .sum();
        Position { line, character }
    }

    /// The byte offset of a position. As the protocol requires, a column
    /// past the end of its line means the end of the line; a line past the
    /// last means the end of the text. A column inside a character means
    /// the start of that character.
    pub(crate) fn offset(&self, position: Position) -> usize {
        let Some((start, end)) = self.index.line_range(position.line) else {
            return self.text.len();
        };
        let mut units = 0;
        for (i, c) in self.text[start..end].char_indices() {
            units += self.encoding.width(c);
            if units > position.character {
                return start + i;
            }
        }
        end
    }
}

/// The correspondence between offsets of the editor's text and of the
/// core's source text.
pub(crate) struct SourceMap {
    /// The length of a leading U+FEFF in the text: 0 or 3.
    bom: usize,
    /// Text offsets of every U+0000, each 1 byte in the text and 3 bytes
    /// (U+FFFD) in the source.
    nuls: Vec<usize>,
}

impl SourceMap {
    pub(crate) fn new(text: &str) -> SourceMap {
        let bom = if text.starts_with('\u{FEFF}') { 3 } else { 0 };
        let nuls = text.match_indices('\0').map(|(i, _)| i).collect();
        SourceMap { bom, nuls }
    }

    /// The text offset of a source offset. An offset inside a U+FFFD that
    /// replaced a U+0000 maps to that U+0000.
    pub(crate) fn text_offset(&self, source: usize) -> usize {
        let mut text = source + self.bom;
        for (k, &n) in self.nuls.iter().enumerate() {
            // Where this U+0000's replacement starts in the source.
            let s = n - self.bom + 2 * k;
            if source >= s + 3 {
                text -= 2;
            } else {
                if source > s {
                    text = n;
                }
                break;
            }
        }
        text
    }

    /// The source offset of a text offset. Offsets inside a leading U+FEFF
    /// map to 0.
    pub(crate) fn source_offset(&self, text: usize) -> usize {
        let before = self.nuls.iter().take_while(|&&n| n < text).count();
        text.saturating_sub(self.bom) + 2 * before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_in_each_encoding() {
        let text = "a\r\n\t😀é\rz";
        let at = |e| Lines::new(text, e);
        let end_of_line_1 = 3 + 1 + 4 + 2;
        for (e, column) in [
            (Encoding::Utf8, 7),
            (Encoding::Utf16, 4),
            (Encoding::Utf32, 3),
        ] {
            let lines = at(e);
            let p = lines.position(end_of_line_1);
            assert_eq!((p.line, p.character), (1, column), "{e:?}");
            assert_eq!(lines.offset(p), end_of_line_1, "{e:?}");
            assert_eq!(lines.position(text.len()).line, 2);
            // Past the end of a line, and past the last line.
            assert_eq!(
                lines.offset(Position {
                    line: 1,
                    character: 99
                }),
                end_of_line_1
            );
            assert_eq!(
                lines.offset(Position {
                    line: 9,
                    character: 0
                }),
                text.len()
            );
        }
        // Inside the surrogate pair of 😀 means its start.
        let lines = at(Encoding::Utf16);
        assert_eq!(
            lines.offset(Position {
                line: 1,
                character: 2
            }),
            4
        );
    }

    #[test]
    fn maps_text_and_source() {
        let plain = SourceMap::new("abc");
        assert_eq!((plain.text_offset(2), plain.source_offset(2)), (2, 2));

        let text = "\u{FEFF}a\0b\0c";
        let source = typemark::parse(text.as_bytes(), &typemark::Options::default()).source;
        assert_eq!(source, "a\u{FFFD}b\u{FFFD}c");
        let map = SourceMap::new(text);
        for (t, s) in [(3, 0), (4, 1), (5, 4), (6, 5), (7, 8), (8, 9)] {
            assert_eq!(map.source_offset(t), s, "text {t}");
            assert_eq!(map.text_offset(s), t, "source {s}");
        }
        assert_eq!(map.text_offset(2), 4);
        assert_eq!(map.source_offset(0), 0);
    }
}
