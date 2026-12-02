//! Every completion item is valid in its position, checked mechanically:
//! for a broad set of documents and cursor positions, each offered item is
//! applied and the document parsed again, and the line the item went into
//! must not gain a diagnostic the spec raises for that kind of insertion.
//!
//! Positions: every offset of every property line of every UTF-8
//! conformance fixture, as written and with the rest of the line removed
//! (typing in progress); every schema identifier and declaration deleted,
//! with the cursor in the hole; and the cases below.

use std::collections::HashMap;
use std::path::Path;

use typemark::{schema_outline, Code, Node, Section, Value};

use super::{complete, Item, Kind};
use crate::document::Document;
use crate::position::SourceMap;

/// Codes that mean an inserted property name is wrong where it was put.
const NAME: &[Code] = &[
    Code::InvalidProperty,
    Code::DuplicateProperty,
    Code::ReservedProperty,
    Code::UnknownDocumentProperty,
    Code::UndeclaredField,
    Code::TableRowContent,
    Code::DeclarationAtDepthSix,
    Code::ConflictingDeclarations,
];

/// Codes that mean an inserted value is wrong for its property.
const VALUE: &[Code] = &[
    Code::InvalidProperty,
    Code::InvalidLayout,
    Code::InvalidListMode,
    Code::InvalidBooleanValue,
];

/// Codes that mean an inserted field type, rule or declaration is wrong.
const SCHEMA: &[Code] = &[
    Code::InvalidProperty,
    Code::InvalidSchema,
    Code::UnknownFieldType,
    Code::UnknownRule,
    Code::DuplicateRule,
    Code::RuleTypeMismatch,
    Code::DuplicateField,
    Code::InvalidFieldName,
    Code::InvalidTitleField,
    Code::InvalidDescField,
];

fn class(kind: Kind) -> &'static [Code] {
    match kind {
        Kind::Property => NAME,
        Kind::Value => VALUE,
        Kind::TypeParameter | Kind::Keyword | Kind::Snippet => SCHEMA,
    }
}

/// The byte range of the line containing `offset`, without its ending.
fn line_at(text: &str, offset: usize) -> (usize, usize) {
    let start = text[..offset].rfind(['\n', '\r']).map_or(0, |i| i + 1);
    let end = text[offset..]
        .find(['\n', '\r'])
        .map_or(text.len(), |i| offset + i);
    (start, end)
}

/// How many diagnostics of each code lie within the line at `offset`.
fn codes_on_line(text: &str, offset: usize) -> HashMap<Code, usize> {
    let parsed = typemark::parse(text.as_bytes(), &typemark::Options::default());
    let map = SourceMap::new(text);
    let (start, end) = line_at(text, offset);
    let mut out = HashMap::new();
    for d in &parsed.diagnostics {
        let (s, e) = (map.text_offset(d.range.start), map.text_offset(d.range.end));
        if start <= s && e <= end && !(s == 0 && e == 0) {
            *out.entry(d.code).or_default() += 1;
        }
    }
    out
}

#[derive(Default)]
struct Tally {
    positions: usize,
    items: HashMap<&'static str, usize>,
    failures: Vec<String>,
}

impl Tally {
    /// Completes at `cursor` (a text offset) and checks every item.
    fn check(&mut self, text: &str, cursor: usize) {
        self.positions += 1;
        let document = Document::new(
            "untitled:test".to_string(),
            None,
            text.to_string(),
            None,
            None,
        );
        let map = SourceMap::new(text);
        let source_cursor = map.source_offset(cursor);
        let before = codes_on_line(text, cursor);
        for Item {
            label,
            kind,
            range,
            text: insert,
            snippet,
            ..
        } in complete(&document, source_cursor, false)
        {
            assert!(!snippet, "no snippets without client support");
            let (s, e) = (map.text_offset(range.start), map.text_offset(range.end));
            let mut after = text.to_string();
            after.replace_range(s..e, &insert);
            let gained: Vec<Code> = codes_on_line(&after, s)
                .into_iter()
                .filter(|(code, n)| {
                    class(kind).contains(code) && *n > before.get(code).copied().unwrap_or(0)
                })
                .map(|(code, _)| code)
                .collect();
            *self
                .items
                .entry(match kind {
                    Kind::Property => "name",
                    Kind::Value => "value",
                    Kind::TypeParameter => "type",
                    Kind::Keyword => "rule",
                    Kind::Snippet => "declaration",
                })
                .or_default() += 1;
            if !gained.is_empty() {
                self.failures.push(format!(
                    "{label:?} at {cursor} in {text:?} gives {after:?} with {gained:?}"
                ));
            }
        }
    }
}

fn sections<'a>(nodes: &'a [Node], out: &mut Vec<&'a Section>) {
    for n in nodes {
        if let Node::Section(s) = n {
            out.push(s);
            sections(&s.children, out);
        }
    }
}

fn fixture_texts() -> Vec<String> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/conformance/fixtures");
    let mut texts: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| {
            let path = e.unwrap().path();
            (path.extension()? == "tmd").then_some(path)
        })
        .filter_map(|p| String::from_utf8(std::fs::read(p).unwrap()).ok())
        .collect();
    texts.sort();
    assert!(!texts.is_empty());
    texts
}

#[test]
fn every_item_is_valid_in_its_position() {
    let mut tally = Tally::default();
    for text in fixture_texts() {
        let parsed = typemark::parse(text.as_bytes(), &typemark::Options::default());
        let map = SourceMap::new(&text);
        let mut all = Vec::new();
        sections(&parsed.document.children, &mut all);
        for p in all.iter().flat_map(|s| &s.properties) {
            let (start, end) = (map.text_offset(p.range.start), map.text_offset(p.range.end));
            for cursor in start + 1..=end {
                if !text.is_char_boundary(cursor) {
                    continue;
                }
                // As written, and typed up to the cursor.
                tally.check(&text, cursor);
                let mut typed = text.clone();
                typed.replace_range(cursor..end, "");
                tally.check(&typed, cursor);
            }
            // Holes in valid schemas: each identifier, and each declaration.
            if let Value::Schema(schema) = &p.value {
                let v = map.text_offset(schema.range.start);
                let value = &text[v..map.text_offset(schema.range.end)];
                let outline = schema_outline(value);
                for d in &outline.declarations {
                    for r in &d.identifiers {
                        let mut holed = text.clone();
                        holed.replace_range(v + r.start..v + r.end, "");
                        tally.check(&holed, v + r.start);
                    }
                    let mut holed = text.clone();
                    let (s, e) = (v + d.range.start, v + d.range.end);
                    let rest = &value[d.range.end..];
                    let gap = rest.len() - rest.trim_start_matches([' ', '\t']).len();
                    holed.replace_range(s..e + gap, "");
                    tally.check(&holed, s);
                }
            }
        }
    }
    // Cases the fixtures may not contain, including ones that once offered
    // invalid items.
    for (text, cursor) in [
        ("# Doc\n@table: title( )\n", "title( "),
        ("# Doc\n@table: title( )\n", "title("),
        ("# Doc\n@table: title?()\n", "title?("),
        ("# Doc\n@table: title(text) title()\n", "title("),
        ("# Doc\n@table: title(text) items()\n", "items("),
        ("# Doc\n@table: title(text) version()\n", "version("),
        ("# Doc\n@table: title(text) pic( alt)\n", "pic("),
        ("# Doc\n@table: title(text) pic( alt alt)\n", "pic("),
        ("# Doc\n@table: title(text) pic( nope)\n", "pic("),
        ("# Doc\n@table: title(text) pic(image )\n", "pic(image"),
        (
            "# Doc\n@table: title(text) pic(image alt )\n",
            "pic(image alt ",
        ),
        ("# Doc\n@table: title(text ", "title(text "),
        ("# Doc\n@table: (", "("),
        ("# Doc\n@table: ", "@table: "),
        ("# Doc\n@table:", "@table:"),
        ("# Doc\n@layout:", "@layout:"),
        ("# Doc\n@layout:\t", "@layout:\t"),
        (
            "# Doc\n\n## C\n@items: c\n@c: title(text) ok(boolean)\n\n### A\n@ok: ",
            "@ok: ",
        ),
        (
            "# Doc\n\n## C\n@items: c\n@c: title(text) ok(boolean)\n\n### A\n@",
            "\n@",
        ),
        (
            "# Doc\n\n## T\n@table: title(text) n(number)\n\n### R\n@",
            "\n@",
        ),
        ("# A\n## B\n### C\n#### D\n##### E\n###### F\n@", "\n@"),
    ] {
        let at = text.rfind(cursor).unwrap() + cursor.len();
        tally.check(text, at);
    }
    assert!(
        tally.failures.is_empty(),
        "{} invalid items, for example:\n{}",
        tally.failures.len(),
        tally.failures[..tally.failures.len().min(20)].join("\n")
    );
    // Every kind of item was offered and checked many times.
    for kind in ["name", "value", "type", "rule", "declaration"] {
        assert!(
            tally.items.get(kind).copied().unwrap_or(0) >= 5,
            "{kind}: {:?} over {} positions",
            tally.items,
            tally.positions
        );
    }
}
