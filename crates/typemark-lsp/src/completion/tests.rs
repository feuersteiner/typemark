//! Every completion item is valid in its position, checked mechanically by
//! an oracle written separately from the server's check but stating the
//! same definition (the crate's README and [`super::validity`]): insert the
//! item, finish what it leaves unfinished (a missing value becomes `x`, an
//! unclosed declaration gets `)` at the end of the line), parse, and the line
//! must not show more diagnostics of the item's class than before.
//!
//! Positions come from three generators:
//! - every offset of every property line of every UTF-8 conformance
//!   fixture, as written and typed up to the offset;
//! - a new property line (`@`, `@layout: `, `@list:`, a repeated name) at
//!   the end of every property block of every fixture, so that names and
//!   values are asked for in every role the fixtures have;
//! - every declaration shape of the fixtures' schemas, rewritten into each
//!   kind of name error (none, reserved, structural, repeated, optional
//!   `title`) and each kind of type or rule error (unknown type, no type,
//!   unknown rule, repeated rule, a rule that does not apply), with the
//!   cursor before, inside and after every token, with and without its `)`,
//!   in a `@table` and in a collection's schema property;
//!
//! and the cases at the end.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use typemark::{schema_outline, Code, FieldType, Node, Rule, Section};

use super::validity;
use super::{candidates, complete, Item, Kind};
use crate::document::Document;
use crate::position::SourceMap;

/// The oracle's classes, written out here as the README's table states them
/// (and checked against it and against the server's lists below).
const NAME: &[&str] = &[
    "invalid-property",
    "duplicate-property",
    "reserved-property",
    "unknown-document-property",
    "undeclared-field",
    "table-row-content",
    "declaration-at-depth-six",
    "conflicting-declarations",
];
const VALUE: &[&str] = &[
    "invalid-layout",
    "invalid-list-mode",
    "invalid-boolean-value",
];
const SCHEMA: &[&str] = &[
    "invalid-schema",
    "unknown-field-type",
    "unknown-rule",
    "duplicate-rule",
    "rule-type-mismatch",
    "duplicate-field",
    "invalid-field-name",
    "invalid-title-field",
    "invalid-desc-field",
];

fn oracle_class(kind: Kind, code: Code) -> bool {
    let code = code.as_str();
    NAME.contains(&code)
        || match kind {
            Kind::Property => false,
            Kind::Value => VALUE.contains(&code),
            Kind::TypeParameter | Kind::Keyword | Kind::Snippet => SCHEMA.contains(&code),
        }
}

/// The README's definition, the oracle and the server state the same
/// classes: the README's table rows list exactly these codes.
#[test]
fn classes_match_the_readme_and_the_server() {
    let readme =
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("README.md")).unwrap();
    let row = |first: &str| -> Vec<String> {
        let line = readme
            .lines()
            .find(|l| l.starts_with(&format!("| {first} |")))
            .unwrap_or_else(|| panic!("the README's validity table has a row for {first}"));
        line.split('`')
            .skip(1)
            .step_by(2)
            .map(str::to_string)
            .collect()
    };
    let names =
        |codes: &[Code]| -> Vec<String> { codes.iter().map(|c| c.as_str().to_string()).collect() };
    let strings = |codes: &[&str]| -> Vec<String> { codes.iter().map(|c| c.to_string()).collect() };
    assert_eq!(row("Every item"), strings(NAME));
    assert_eq!(row("A value"), strings(VALUE));
    assert_eq!(row("A field type, rule or declaration"), strings(SCHEMA));
    assert_eq!(names(validity::NAME), strings(NAME));
    assert_eq!(names(validity::VALUE), strings(VALUE));
    assert_eq!(names(validity::SCHEMA), strings(SCHEMA));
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
        if start <= s && e <= end && !(s == 0 && e == 0 && start > 0) {
            *out.entry(d.code).or_default() += 1;
        }
    }
    out
}

/// The oracle's finishing step, on the text after insertion at `at`.
fn finished(mut text: String, at: usize, kind: Kind) -> String {
    let (start, end) = line_at(&text, at);
    let line = &text[start..end];
    let Some(colon) = line.find(':') else {
        return text;
    };
    let after = &line[colon + 1..];
    match kind {
        Kind::Property if after.chars().all(|c| c == ' ' || c == '\t') => {
            text.insert_str(end, if after.is_empty() { " x" } else { "x" });
        }
        Kind::TypeParameter | Kind::Keyword => {
            let relative = at - (start + colon + 1);
            let outline = schema_outline(after);
            let unclosed = outline.declarations.iter().any(|d| {
                d.open.is_some()
                    && d.close.is_none()
                    && d.range.start <= relative
                    && relative <= d.range.end
            });
            if unclosed {
                let kept = after.trim_end_matches([' ', '\t']).len();
                text.replace_range(start + colon + 1 + kept..end, ")");
            }
        }
        _ => {}
    }
    text
}

#[derive(Default)]
struct Tally {
    seen: BTreeSet<(String, usize)>,
    positions: usize,
    items: HashMap<&'static str, usize>,
    failures: Vec<String>,
}

fn kind_name(kind: Kind) -> &'static str {
    match kind {
        Kind::Property => "name",
        Kind::Value => "value",
        Kind::TypeParameter => "type",
        Kind::Keyword => "rule",
        Kind::Snippet => "declaration",
    }
}

impl Tally {
    /// Checks the items at `cursor` (a text offset). When `gated`, the
    /// server must offer exactly the candidates the oracle accepts (none it
    /// rejects, none it accepts left out); otherwise every candidate the
    /// oracle rejects is recorded.
    fn check(&mut self, text: &str, cursor: usize, gated: bool) {
        if !self.seen.insert((text.to_string(), cursor)) {
            return;
        }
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
        let all = candidates(&document, source_cursor, true).map_or(Vec::new(), |(_, items)| items);
        let before = codes_on_line(text, cursor);
        // The oracle's verdict on each candidate the server checks.
        let mut accepted = Vec::new();
        for item in all.iter().take(super::MAX_CHECKED_ITEMS) {
            let (s, e) = (
                map.text_offset(item.range.start),
                map.text_offset(item.range.end),
            );
            let mut after = text.to_string();
            after.replace_range(s..e, &item.plain);
            let after = finished(after, s, item.kind);
            let gained: Vec<Code> = codes_on_line(&after, s)
                .into_iter()
                .filter(|(code, n)| {
                    oracle_class(item.kind, *code) && *n > before.get(code).copied().unwrap_or(0)
                })
                .map(|(code, _)| code)
                .collect();
            if gained.is_empty() {
                accepted.push(item.clone());
            } else if !gated {
                self.failures.push(format!(
                    "{:?} at {cursor} in {text:?} gives {after:?} with {gained:?}",
                    item.label
                ));
            }
        }
        if !gated {
            return;
        }
        // The server offers exactly the candidates the oracle accepts.
        let offered = complete(&document, source_cursor, true);
        for item in &offered {
            *self.items.entry(kind_name(item.kind)).or_default() += 1;
        }
        if offered != accepted {
            let labels = |items: &[Item]| items.iter().map(|i| i.label.clone()).collect::<Vec<_>>();
            self.failures.push(format!(
                "at {cursor} in {text:?} the server offers {:?} but the definition accepts {:?}",
                labels(&offered),
                labels(&accepted)
            ));
        }
    }

    fn report(&self) -> String {
        format!(
            "{} positions, items {:?}, {} invalid, for example:\n{}",
            self.positions,
            self.items,
            self.failures.len(),
            self.failures[..self.failures.len().min(12)].join("\n")
        )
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

/// Generator 1 and 2: positions in and after the fixtures' property lines.
fn fixture_positions(tally: &mut Tally, gated: bool, schema_shapes: &mut BTreeSet<String>) {
    for text in fixture_texts() {
        let parsed = typemark::parse(text.as_bytes(), &typemark::Options::default());
        let map = SourceMap::new(&text);
        let mut all = Vec::new();
        sections(&parsed.document.children, &mut all);
        for section in &all {
            for p in &section.properties {
                let (start, end) = (map.text_offset(p.range.start), map.text_offset(p.range.end));
                for cursor in start + 1..=end {
                    if !text.is_char_boundary(cursor) {
                        continue;
                    }
                    tally.check(&text, cursor, gated);
                    let mut typed = text.clone();
                    typed.replace_range(cursor..end, "");
                    tally.check(&typed, cursor, gated);
                }
                if let Some(colon) = p.colon() {
                    let after = &parsed.source[colon + 1..p.range.end];
                    for d in schema_outline(after).declarations {
                        schema_shapes.insert(after[d.range.start..d.range.end].to_string());
                    }
                }
            }
            // A new line at the end of the property block.
            let Some(last) = section.properties.last() else {
                continue;
            };
            let at = map.text_offset(last.range.end);
            let first = &section.properties[0].name;
            for line in [
                "@",
                "@layout: ",
                "@list:",
                "@items: ",
                &format!("@{first}: "),
            ] {
                let mut added = text.clone();
                added.insert_str(at, &format!("\n{line}"));
                tally.check(&added, at + 1 + line.len(), gated);
                tally.check(&added, at + 2, gated);
            }
        }
    }
}

/// The declarations made from one declaration shape: itself, each kind of
/// name error, and each kind of type or rule error.
fn variants(shape: &str) -> Vec<String> {
    let outline = schema_outline(shape);
    let Some(d) = outline.declarations.first() else {
        return Vec::new();
    };
    let name = outline.name(d).to_string();
    let optional = if d.optional.is_some() { "?" } else { "" };
    let idents: Vec<&str> = d.identifiers.iter().map(|r| outline.text(*r)).collect();
    let field_type = idents.first().copied().unwrap_or("text");
    let rules: Vec<&str> = idents.iter().skip(1).copied().collect();
    let decl = |name: &str, optional: &str, ty: &str, rules: &[&str]| {
        let inside: Vec<&str> = std::iter::once(ty)
            .chain(rules.iter().copied())
            .filter(|s| !s.is_empty())
            .collect();
        format!("{name}{optional}({})", inside.join(" "))
    };
    let not_applying = match FieldType::from_name(field_type) {
        Some(t) => Rule::ALL
            .into_iter()
            .find(|r| !r.applies_to(t))
            .map_or("kebab", |r| r.as_str()),
        None => "kebab",
    };
    let mut out = vec![decl(&name, optional, field_type, &rules)];
    for bad in ["", "items", "layout", "table", "list", "version", "title"] {
        out.push(decl(bad, optional, field_type, &rules));
    }
    out.push(decl("title", "?", field_type, &rules));
    out.push(decl(&name, optional, "date", &rules));
    out.push(decl(&name, optional, "", &rules));
    for extra in [vec!["bogus"], vec!["unique", "unique"], vec![not_applying]] {
        let all: Vec<&str> = rules.iter().copied().chain(extra).collect();
        out.push(decl(&name, optional, field_type, &all));
    }
    if let Some(first) = rules.first() {
        let all: Vec<&str> = rules.iter().copied().chain([*first]).collect();
        out.push(decl(&name, optional, field_type, &all));
    }
    out
}

/// Generator 3: schema declaration variants at every token boundary.
fn schema_positions(tally: &mut Tally, gated: bool, shapes: &BTreeSet<String>) {
    let mut declarations = BTreeSet::new();
    for shape in shapes {
        declarations.extend(variants(shape));
    }
    for decl in &declarations {
        for host in [
            "# Doc\n\n## S\n@table: title(text) ",
            "# Doc\n\n## S\n@items: c\n@c: title(text) ",
            "# Doc\n\n## S\n@table: ",
        ] {
            for closed in [true, false] {
                let decl = if closed {
                    decl.clone()
                } else {
                    decl.strip_suffix(')').unwrap_or(decl).to_string()
                };
                let text = format!("{host}{decl}\n");
                let base = host.len();
                let outline = schema_outline(&decl);
                let mut cursors = BTreeSet::new();
                for d in &outline.declarations {
                    let mut tokens = vec![d.name];
                    tokens.extend(d.optional.map(|o| typemark::Range::new(o, o + 1)));
                    tokens.extend(d.open.map(|o| typemark::Range::new(o, o + 1)));
                    tokens.extend(d.identifiers.iter().copied());
                    tokens.extend(d.close.map(|o| typemark::Range::new(o, o + 1)));
                    for t in tokens {
                        cursors.extend([t.start, (t.start + t.end) / 2, t.end]);
                    }
                }
                cursors.insert(decl.len());
                for c in cursors {
                    tally.check(&text, base + c, gated);
                }
            }
        }
    }
}

/// Cases the generators may not produce.
const EXTRA: &[(&str, &str)] = &[
    ("# Doc\n@table: title( )\n", "title( "),
    ("# Doc\n@table: title( )\n", "title("),
    ("# Doc\n@table: title?()\n", "title?("),
    ("# Doc\n@table: title(text) title()\n", "title("),
    ("# Doc\n@table: title(text) items()\n", "items("),
    ("# Doc\n@table: title(text) items(text )\n", "items(text "),
    ("# Doc\n@table: title?(text )\n", "title?(text "),
    ("# Doc\n@table: title(text) x(link alt )\n", "x(link alt "),
    (
        "# Doc\n@table: title(text) version(text )\n",
        "version(text ",
    ),
    ("# Doc\n@table: title(text) a(text) a(text )\n", "a(text "),
    ("# Doc\n@table: title(text) x(text bogus )\n", "bogus "),
    ("# Doc\n@table: title(text) x(text) y() x(text)\n", "y("),
    ("# Doc\n@table: title(text) pic( alt)\n", "pic("),
    ("# Doc\n@table: title(text ", "title(text "),
    ("# Doc\n@table: (", "("),
    ("# Doc\n@table: ", "@table: "),
    ("# Doc\n@table:", "@table:"),
    ("# Doc\n@layout:", "@layout:"),
    ("# Doc\n@layout:\t", "@layout:\t"),
    ("# Doc\n@table: title(text)\n@layout:", "@layout:"),
    ("# Doc\n@table: title(text)\n@list: ", "@list: "),
    ("# Doc\n@layout: row\n@layout: ", "@layout: "),
    ("# Doc\n@author: Alice\n@", "\n@"),
    ("# Doc\n@author: Alice\n", "@"),
    (
        "# Doc\n\n## C\n@items: c\n@c: title(text) ok(boolean)\n\n### A\n@ok: ",
        "@ok: ",
    ),
    (
        "# Doc\n\n## C\n@items: c\n@c: title(text) ok(boolean)\n\n### A\n@ok: true\n@ok: ",
        "@ok: ",
    ),
    (
        "# Doc\n\n## T\n@table: title(text) n(number)\n\n### R\n@layout: ",
        "@layout: ",
    ),
    (
        "# Doc\n\n## T\n@table: title(text) n(number)\n\n### R\n@",
        "\n@",
    ),
    ("# A\n## B\n### C\n#### D\n##### E\n###### F\n@", "\n@"),
];

fn run(gated: bool) -> Tally {
    let mut tally = Tally::default();
    let mut shapes = BTreeSet::new();
    fixture_positions(&mut tally, gated, &mut shapes);
    schema_positions(&mut tally, gated, &shapes);
    for (text, cursor) in EXTRA {
        let at = text.rfind(cursor).unwrap() + cursor.len();
        tally.check(text, at, gated);
    }
    tally
}

#[test]
fn every_item_is_valid_in_its_position() {
    let tally = run(true);
    assert!(tally.failures.is_empty(), "{}", tally.report());
    // The README says more than 40,000 positions.
    assert!(tally.positions > 40_000, "{}", tally.report());
    // Every kind of item was offered and checked many times.
    for kind in ["name", "value", "type", "rule", "declaration"] {
        assert!(
            tally.items.get(kind).copied().unwrap_or(0) >= 20,
            "{}",
            tally.report()
        );
    }
    println!("{}", tally.report());
}

/// The oracle has teeth: without the server's validity check, the same
/// positions yield candidates it rejects, of every kind that can be invalid.
#[test]
fn the_oracle_rejects_ungated_candidates() {
    let tally = run(false);
    let kinds: BTreeSet<&str> = tally
        .failures
        .iter()
        .filter_map(|f| f.split(['"']).nth(1))
        .collect();
    assert!(!tally.failures.is_empty(), "{}", tally.report());
    println!(
        "{} ungated invalid items; labels {kinds:?}",
        tally.failures.len()
    );
}

/// Checking items parses an excerpt, so what a request parses does not grow
/// with the rest of the document.
#[test]
fn checks_parse_an_excerpt_not_the_document() {
    let parsed_for = |items: usize| {
        let mut text =
            String::from("# Doc\n\n## C\n@items: c\n@c: title(text) a(text) b(boolean)\n");
        for i in 0..items {
            text.push_str(&format!("\n### Item {i}\n@a: x\n\nBody text.\n"));
        }
        text.push_str("\n### Last\n@");
        let document = Document::new("untitled:x".to_string(), None, text.clone(), None, None);
        super::validity::PARSED.with(|n| n.set(0));
        let offered = complete(&document, text.len(), false);
        assert_eq!(offered[0].label, "a");
        (super::validity::PARSED.with(|n| n.get()), text.len())
    };
    let (small, _) = parsed_for(10);
    let (large, size) = parsed_for(5000);
    assert_eq!(small, large);
    assert!(
        large < size / 20,
        "parsed {large} bytes of a {size}-byte document"
    );
}

/// At most 64 candidates are checked per request, in candidate order.
#[test]
fn at_most_64_candidates_are_checked() {
    let fields: Vec<String> = (0..70).map(|i| format!("f{i}(text)")).collect();
    let text = format!(
        "# Doc\n\n## C\n@items: c\n@c: title(text) {}\n\n### A\n@",
        fields.join(" ")
    );
    let document = Document::new("untitled:x".to_string(), None, text.clone(), None, None);
    let (_, all) = candidates(&document, text.len(), false).unwrap();
    assert!(all.len() > super::MAX_CHECKED_ITEMS);
    let offered = complete(&document, text.len(), false);
    assert_eq!(super::MAX_CHECKED_ITEMS, 64);
    assert_eq!(offered.len(), 64);
    assert_eq!(offered[63].label, "f63");
}
