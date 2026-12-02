//! An open document: the editor's text, the core's parse of it, and the
//! reference root it is checked against.

use std::path::PathBuf;

use serde_json::{json, Value};
use typemark::{Options, Parsed, Range};

use crate::position::{Encoding, Lines, Position, SourceMap};
use crate::root::Located;

pub(crate) struct Document {
    pub(crate) uri: String,
    pub(crate) version: Option<i64>,
    /// The text as the editor has it.
    pub(crate) text: String,
    /// The file's path, for a `file:` URI.
    pub(crate) path: Option<PathBuf>,
    /// The root and file system references are checked against; `None`
    /// when the document has no path, so references are unchecked.
    pub(crate) root: Option<Located>,
    /// The core's result for `text`.
    pub(crate) parsed: Parsed,
}

impl Document {
    pub(crate) fn new(
        uri: String,
        version: Option<i64>,
        text: String,
        path: Option<PathBuf>,
        root: Option<Located>,
    ) -> Document {
        let parsed = parse(&text, root.as_ref());
        Document {
            uri,
            version,
            text,
            path,
            root,
            parsed,
        }
    }

    /// Parses another text with this document's options, as for checking a
    /// quick fix before offering it.
    pub(crate) fn parse(&self, text: &str) -> Parsed {
        parse(text, self.root.as_ref())
    }

    /// Parses the current text again, after it or the root changed.
    pub(crate) fn reparse(&mut self) {
        self.parsed = parse(&self.text, self.root.as_ref());
    }

    /// Converts between protocol positions and offsets of the source text.
    pub(crate) fn view(&self, encoding: Encoding) -> View<'_> {
        View {
            lines: Lines::new(&self.text, encoding),
            map: SourceMap::new(&self.text),
        }
    }
}

fn parse(text: &str, root: Option<&Located>) -> Parsed {
    match root {
        Some(located) => typemark::parse(text.as_bytes(), &located.options()),
        None => typemark::parse(text.as_bytes(), &Options::default()),
    }
}

pub(crate) struct View<'a> {
    pub(crate) lines: Lines<'a>,
    pub(crate) map: SourceMap,
}

impl View<'_> {
    /// The protocol position of a source offset.
    pub(crate) fn position(&self, source: usize) -> Position {
        self.lines.position(self.map.text_offset(source))
    }

    /// The source offset of a protocol position.
    pub(crate) fn source_offset(&self, position: Position) -> usize {
        self.map.source_offset(self.lines.offset(position))
    }

    /// The protocol range of a source range, as JSON.
    pub(crate) fn range(&self, range: Range) -> Value {
        range_json(self.position(range.start), self.position(range.end))
    }

    /// The protocol positions of many source ranges, in time linear in the
    /// text's length plus the number of ranges.
    pub(crate) fn ranges(&self, ranges: &[Range]) -> Vec<(Position, Position)> {
        let offsets: Vec<usize> = ranges
            .iter()
            .flat_map(|r| [r.start, r.end])
            .map(|o| self.map.text_offset(o))
            .collect();
        let positions = self.lines.positions(&offsets);
        positions.chunks(2).map(|p| (p[0], p[1])).collect()
    }
}

pub(crate) fn position_json(p: Position) -> Value {
    json!({ "line": p.line, "character": p.character })
}

pub(crate) fn range_json(start: Position, end: Position) -> Value {
    json!({ "start": position_json(start), "end": position_json(end) })
}

/// Reads a protocol position.
pub(crate) fn read_position(value: &Value) -> Option<Position> {
    let number = |key: &str| {
        value
            .get(key)?
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
    };
    Some(Position {
        line: number("line")?,
        character: number("character")?,
    })
}

/// Reads a protocol range.
pub(crate) fn read_range(value: &Value) -> Option<(Position, Position)> {
    Some((
        read_position(value.get("start")?)?,
        read_position(value.get("end")?)?,
    ))
}
