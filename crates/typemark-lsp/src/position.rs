//! Positions: the editor's text and the core's source text, and protocol
//! positions (zero-based line and column) in the negotiated encoding.
//!
//! The editor's text and [`typemark::Parsed::source`] differ only where the
//! core decodes the input (ENC-1, ENC-2): a leading U+FEFF is removed and
//! every U+0000 becomes U+FFFD. Ranges from the core are mapped to the
//! editor's text first, then converted to lines and columns of that text.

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
    /// The offset of each line's first character.
    starts: Vec<usize>,
    encoding: Encoding,
}

impl<'a> Lines<'a> {
    pub(crate) fn new(text: &'a str, encoding: Encoding) -> Lines<'a> {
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
        Lines {
            text,
            starts,
            encoding,
        }
    }

    /// An offset clamped to the text and moved back to a character start.
    fn clamp(&self, offset: usize) -> usize {
        let mut offset = offset.min(self.text.len());
        while !self.text.is_char_boundary(offset) {
            offset -= 1;
        }
        offset
    }

    fn line_of(&self, offset: usize) -> usize {
        self.starts.partition_point(|&s| s <= offset) - 1
    }

    fn units(&self, from: usize, to: usize) -> usize {
        #[cfg(test)]
        tests::SCANNED.with(|n| n.set(n.get() + (to - from)));
        self.text[from..to]
            .chars()
            .map(|c| self.encoding.width(c))
            .sum()
    }

    /// The position of a byte offset of the text.
    pub(crate) fn position(&self, offset: usize) -> Position {
        let offset = self.clamp(offset);
        let line = self.line_of(offset);
        let character = self.units(self.starts[line], offset);
        Position { line, character }
    }

    /// The positions of many byte offsets, in time linear in the length of
    /// the text plus the number of offsets: they are converted in sorted
    /// order, counting each column on from the previous offset on the same
    /// line instead of from the line's start.
    pub(crate) fn positions(&self, offsets: &[usize]) -> Vec<Position> {
        let mut order: Vec<usize> = (0..offsets.len()).collect();
        order.sort_by_key(|&i| offsets[i]);
        let mut out = vec![
            Position {
                line: 0,
                character: 0
            };
            offsets.len()
        ];
        let (mut at, mut line, mut character) = (0, 0, 0);
        for i in order {
            let offset = self.clamp(offsets[i]);
            let target = self.line_of(offset);
            if target != line || offset < at {
                (at, line, character) = (self.starts[target], target, 0);
            }
            character += self.units(at, offset);
            at = offset;
            out[i] = Position { line, character };
        }
        out
    }

    /// The byte offset of a position. As the protocol requires, a column
    /// past the end of its line means the end of the line; a line past the
    /// last means the end of the text. A column inside a character means
    /// the start of that character.
    pub(crate) fn offset(&self, position: Position) -> usize {
        let Some(&start) = self.starts.get(position.line) else {
            return self.text.len();
        };
        let end = self.text[start..]
            .find(['\n', '\r'])
            .map_or(self.text.len(), |i| start + i);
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
    /// Source offsets of those U+FFFD.
    replaced: Vec<usize>,
}

impl SourceMap {
    pub(crate) fn new(text: &str) -> SourceMap {
        let bom = if text.starts_with('\u{FEFF}') { 3 } else { 0 };
        let nuls: Vec<usize> = text.match_indices('\0').map(|(i, _)| i).collect();
        let replaced = nuls
            .iter()
            .enumerate()
            .map(|(k, &n)| n - bom + 2 * k)
            .collect();
        SourceMap {
            bom,
            nuls,
            replaced,
        }
    }

    /// The text offset of a source offset. An offset inside a U+FFFD that
    /// replaced a U+0000 maps to that U+0000.
    pub(crate) fn text_offset(&self, source: usize) -> usize {
        let whole = self.replaced.partition_point(|&s| s + 3 <= source);
        match self.replaced.get(whole) {
            Some(&s) if s < source => self.nuls[whole],
            _ => source + self.bom - 2 * whole,
        }
    }

    /// The source offset of a text offset. Offsets inside a leading U+FEFF
    /// map to 0.
    pub(crate) fn source_offset(&self, text: usize) -> usize {
        let before = self.nuls.partition_point(|&n| n < text);
        text.saturating_sub(self.bom) + 2 * before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    thread_local! {
        /// Bytes of text scanned to count columns, to test how conversion
        /// scales.
        pub(super) static SCANNED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    }

    /// `Lines` counts columns in three encodings and converts many offsets in
    /// one pass, which the core's `LineIndex` (UTF-16, one offset at a time)
    /// does not; in UTF-16 the two agree on every offset and every position
    /// of every UTF-8 conformance fixture, in both directions.
    #[test]
    fn agrees_with_the_core_line_index() {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/conformance/fixtures"
        );
        let mut checked = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "tmd") {
                continue;
            }
            let Ok(text) = String::from_utf8(std::fs::read(&path).unwrap()) else {
                continue;
            };
            let ours = Lines::new(&text, Encoding::Utf16);
            let core = typemark::LineIndex::new(&text);
            let offsets: Vec<usize> = (0..=text.len() + 2).collect();
            let bulk = ours.positions(&offsets);
            for (&o, p) in offsets.iter().zip(&bulk) {
                let c = core.position(o);
                assert_eq!((p.line, p.character), (c.line, c.character), "{path:?} {o}");
                assert_eq!(ours.position(o), *p, "{path:?} {o}");
                assert_eq!(ours.offset(*p), core.offset(c), "{path:?} {o}");
                // Past the end of a line and past the last line, too.
                let past = typemark::Position {
                    line: c.line,
                    character: c.character + 3,
                };
                let ours_past = Position {
                    line: c.line,
                    character: c.character + 3,
                };
                assert_eq!(ours.offset(ours_past), core.offset(past), "{path:?} {o}");
                checked += 1;
            }
            assert_eq!(ours.starts.len(), core.line_count(), "{path:?}");
        }
        assert!(checked > 0);
    }

    #[test]
    fn many_positions_scan_the_text_once() {
        // One long line with an offset every few characters, given out of
        // order: converting them one by one would scan the line for each.
        let line = "ab😀 ".repeat(20_000);
        let text = format!("x\n{line}\nend");
        let offsets: Vec<usize> = (2..text.len())
            .step_by(7)
            .filter(|&o| text.is_char_boundary(o))
            .rev()
            .collect();
        let lines = Lines::new(&text, Encoding::Utf16);
        SCANNED.with(|n| n.set(0));
        let bulk = lines.positions(&offsets);
        let scanned = SCANNED.with(|n| n.get());
        assert!(scanned <= text.len(), "scanned {scanned} of {}", text.len());
        // The same results as one by one.
        for (o, p) in offsets.iter().zip(&bulk).step_by(997) {
            assert_eq!(lines.position(*o), *p);
        }
        assert_eq!(lines.positions(&[]), vec![]);
    }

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
