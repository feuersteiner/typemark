//! Conversion between byte offsets and line/column positions, for editors
//! and the language server.

/// A zero-based line and a column counted in UTF-16 code units, as the
/// Language Server Protocol counts them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Position {
    /// Zero-based line.
    pub line: usize,
    /// Zero-based column in UTF-16 code units.
    pub character: usize,
}

/// Line starts of a source text, for converting between byte offsets and
/// [`Position`]s. Lines end at LF, CR, or CRLF (ENC-3). Unlike the line list
/// of ENC-3, a line ending at the very end of the text is followed by one
/// more, empty line, so that the end of the text has a position.
#[derive(Clone, Debug)]
pub struct LineIndex<'a> {
    text: &'a str,
    starts: Vec<usize>,
}

impl<'a> LineIndex<'a> {
    /// Indexes a source text, normally [`crate::Parsed::source`].
    pub fn new(text: &'a str) -> LineIndex<'a> {
        let b = text.as_bytes();
        let mut starts = vec![0];
        let mut i = 0;
        while i < b.len() {
            match b[i] {
                b'\r' if b.get(i + 1) == Some(&b'\n') => {
                    i += 2;
                    starts.push(i);
                }
                b'\r' | b'\n' => {
                    i += 1;
                    starts.push(i);
                }
                _ => i += 1,
            }
        }
        LineIndex { text, starts }
    }

    /// The number of lines.
    pub fn line_count(&self) -> usize {
        self.starts.len()
    }

    /// The byte offsets of a line's first character and of its end, before
    /// its line ending. `None` past the last line.
    pub fn line_range(&self, line: usize) -> Option<(usize, usize)> {
        let start = *self.starts.get(line)?;
        let b = self.text.as_bytes();
        let mut end = start;
        while end < b.len() && b[end] != b'\n' && b[end] != b'\r' {
            end += 1;
        }
        Some((start, end))
    }

    /// The position of a byte offset. An offset past the end is clamped to
    /// the end, and one inside a character to the character's start.
    pub fn position(&self, offset: usize) -> Position {
        let mut offset = offset.min(self.text.len());
        while !self.text.is_char_boundary(offset) {
            offset -= 1;
        }
        let line = self.starts.partition_point(|&s| s <= offset) - 1;
        let start = self.starts[line];
        let character = self.text[start..offset].chars().map(char::len_utf16).sum();
        Position { line, character }
    }

    /// The byte offset of a position. A column past the end of its line is
    /// clamped to the line's end, a column inside a surrogate pair to the
    /// character's start, and a line past the last to the end of the text.
    pub fn offset(&self, position: Position) -> usize {
        let Some((start, end)) = self.line_range(position.line) else {
            return self.text.len();
        };
        let mut units = 0;
        for (i, c) in self.text[start..end].char_indices() {
            let next = units + c.len_utf16();
            if next > position.character {
                return start + i;
            }
            units = next;
        }
        end
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts() {
        let idx = LineIndex::new("a\r\n😀b\rc\n");
        assert_eq!(idx.line_count(), 4);
        assert_eq!(
            idx.position(3),
            Position {
                line: 1,
                character: 0
            }
        );
        assert_eq!(
            idx.position(7),
            Position {
                line: 1,
                character: 2
            }
        );
        assert_eq!(
            idx.position(5),
            Position {
                line: 1,
                character: 0
            }
        );
        assert_eq!(
            idx.offset(Position {
                line: 1,
                character: 2
            }),
            7
        );
        assert_eq!(
            idx.offset(Position {
                line: 1,
                character: 1
            }),
            3
        );
        assert_eq!(
            idx.offset(Position {
                line: 2,
                character: 9
            }),
            10
        );
        assert_eq!(
            idx.offset(Position {
                line: 3,
                character: 0
            }),
            11
        );
        assert_eq!(
            idx.position(11),
            Position {
                line: 3,
                character: 0
            }
        );
        assert_eq!(
            idx.offset(Position {
                line: 9,
                character: 0
            }),
            11
        );
    }
}
