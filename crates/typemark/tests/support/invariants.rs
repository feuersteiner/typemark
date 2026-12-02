//! Invariants every parse result must satisfy, shared by the no-panic test,
//! the conformance test and the fuzz targets:
//!
//! - every range lies in the source text, starts no later than it ends, and
//!   falls on character boundaries;
//! - every node lies within its parent, and siblings follow one another in
//!   source order without overlapping;
//! - text nodes are never empty, lists never empty, schemas never empty;
//! - diagnostics are in bounds and sorted, HTML exists exactly for valid
//!   documents, and offsets survive a round trip through positions.

use typemark::*;

fn check_range(source: &str, r: Range, what: &str) {
    assert!(r.start <= r.end, "{what}: range {r:?} is reversed");
    assert!(
        r.end <= source.len(),
        "{what}: range {r:?} exceeds the source ({})",
        source.len()
    );
    assert!(
        source.is_char_boundary(r.start) && source.is_char_boundary(r.end),
        "{what}: range {r:?} splits a character"
    );
}

/// Children lie within `parent` and follow one another without overlap.
fn ordered(parent: Range, children: impl IntoIterator<Item = Range>, what: &str) {
    let mut prev: Option<Range> = None;
    for r in children {
        assert!(
            parent.start <= r.start && r.end <= parent.end,
            "{what}: child {r:?} lies outside its parent {parent:?}"
        );
        if let Some(p) = prev {
            assert!(
                p.end <= r.start,
                "{what}: sibling {r:?} overlaps or precedes {p:?}"
            );
        }
        prev = Some(r);
    }
}

fn inlines(source: &str, parent: Range, nodes: &[Inline]) {
    ordered(parent, nodes.iter().map(Inline::range), "inline");
    for n in nodes {
        check_range(source, n.range(), "inline");
        match n {
            Inline::Text { value, .. } => assert!(!value.is_empty(), "empty text node"),
            Inline::Italic { range, children }
            | Inline::Bold { range, children }
            | Inline::Underline { range, children } => inlines(source, *range, children),
            Inline::Link(l) => inlines(source, l.range, &l.children),
            _ => {}
        }
    }
}

fn value(source: &str, v: &Value) {
    check_range(source, v.range(), "value");
    match v {
        Value::Markdown { range, children } => inlines(source, *range, children),
        Value::Link(l) => inlines(source, l.range, &l.children),
        Value::Schema(s) => {
            assert!(!s.fields.is_empty(), "empty schema");
            ordered(
                s.range,
                s.fields.iter().map(|f| f.range),
                "field declaration",
            );
            for f in &s.fields {
                check_range(source, f.range, "field declaration");
            }
        }
        _ => {}
    }
}

fn blocks(source: &str, parent: Range, list: &[Block]) {
    ordered(parent, list.iter().map(Block::range), "block");
    for b in list {
        block(source, b);
    }
}

fn block(source: &str, b: &Block) {
    check_range(source, b.range(), "block");
    match b {
        Block::Paragraph(p) => inlines(source, p.range, &p.children),
        Block::Heading(h) => inlines(source, h.range, &h.children),
        Block::BlockQuote { range, children } => blocks(source, *range, children),
        Block::List(l) => {
            assert!(!l.items.is_empty(), "list without items");
            ordered(l.range, l.items.iter().map(|i| i.range), "list item");
            for item in &l.items {
                check_range(source, item.range, "list item");
                blocks(source, item.range, &item.children);
            }
        }
        _ => {}
    }
}

fn node(source: &str, n: &Node) {
    match n {
        Node::Section(s) => {
            check_range(source, s.range, "section");
            assert!((1..=6).contains(&s.depth), "section depth {}", s.depth);
            check_range(source, s.heading.range, "heading");
            inlines(source, s.heading.range, &s.heading.children);
            // The heading, then the property lines, then the children.
            let parts = std::iter::once(s.heading.range)
                .chain(s.properties.iter().map(|p| p.range))
                .chain(s.children.iter().map(Node::range));
            ordered(s.range, parts, "section part");
            assert_eq!(
                s.range.start, s.heading.range.start,
                "section starts at its heading"
            );
            for p in &s.properties {
                check_range(source, p.range, "property");
                value(source, &p.value);
                let v = p.value.range();
                assert!(
                    p.range.start <= v.start && v.end <= p.range.end,
                    "value {v:?} lies outside its property {:?}",
                    p.range
                );
            }
            for f in s.fields.iter().flatten() {
                check_range(source, f.range, "field");
                value(source, &f.value);
                assert!(
                    s.range.start <= f.range.start && f.range.end <= s.range.end,
                    "field {:?} lies outside its section {:?}",
                    f.range,
                    s.range
                );
            }
            for c in &s.children {
                node(source, c);
            }
        }
        Node::Frontmatter(f) => check_range(source, f.range, "frontmatter"),
        Node::Block(b) => block(source, b),
    }
}

/// Checks a parse result and exercises every output.
pub fn check(parsed: &Parsed) {
    let source = &parsed.source;
    assert_eq!(parsed.document.range, Range::new(0, source.len()));
    ordered(
        parsed.document.range,
        parsed.document.children.iter().map(Node::range),
        "document child",
    );
    for c in &parsed.document.children {
        node(source, c);
    }
    for d in &parsed.diagnostics {
        check_range(source, d.range, "diagnostic");
        for r in &d.related {
            check_range(source, *r, "related range");
        }
    }
    for w in parsed.diagnostics.windows(2) {
        let key = |d: &Diagnostic| {
            (
                d.range.start,
                d.range.end,
                d.code.as_str(),
                d.message.clone(),
            )
        };
        assert!(key(&w[0]) <= key(&w[1]), "diagnostics are not sorted");
    }
    let json = parsed.to_json();
    assert!(json.starts_with("{\n") && json.ends_with("}\n"));
    assert_eq!(parsed.to_html().is_some(), parsed.is_valid());
    let index = parsed.line_index();
    for d in &parsed.diagnostics {
        let p = index.position(d.range.start);
        assert_eq!(index.offset(p), d.range.start, "offset/position round trip");
    }
}
