//! Invariants every parse result must satisfy, shared by the no-panic test
//! and the fuzz targets: every range lies in the source text, starts no later
//! than it ends, and falls on character boundaries; HTML exists exactly for
//! valid documents; diagnostics are sorted.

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

fn inlines(source: &str, nodes: &[Inline]) {
    for n in nodes {
        check_range(source, n.range(), "inline");
        match n {
            Inline::Text { value, .. } => assert!(!value.is_empty(), "empty text node"),
            Inline::Italic { children, .. }
            | Inline::Bold { children, .. }
            | Inline::Underline { children, .. } => inlines(source, children),
            Inline::Link(l) => inlines(source, &l.children),
            _ => {}
        }
    }
}

fn value(source: &str, v: &Value) {
    check_range(source, v.range(), "value");
    match v {
        Value::Markdown { children, .. } => inlines(source, children),
        Value::Link(l) => inlines(source, &l.children),
        Value::Schema(s) => {
            assert!(!s.fields.is_empty(), "empty schema");
            for f in &s.fields {
                check_range(source, f.range, "field declaration");
            }
        }
        _ => {}
    }
}

fn block(source: &str, b: &Block) {
    check_range(source, b.range(), "block");
    match b {
        Block::Paragraph(p) => inlines(source, &p.children),
        Block::Heading(h) => inlines(source, &h.children),
        Block::BlockQuote { children, .. } => children.iter().for_each(|c| block(source, c)),
        Block::List(l) => {
            assert!(!l.items.is_empty(), "list without items");
            for item in &l.items {
                check_range(source, item.range, "list item");
                item.children.iter().for_each(|c| block(source, c));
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
            inlines(source, &s.heading.children);
            for p in &s.properties {
                check_range(source, p.range, "property");
                value(source, &p.value);
            }
            for f in s.fields.iter().flatten() {
                check_range(source, f.range, "field");
                value(source, &f.value);
            }
            s.children.iter().for_each(|c| node(source, c));
        }
        Node::Frontmatter(f) => check_range(source, f.range, "frontmatter"),
        Node::Block(b) => block(source, b),
    }
}

/// Checks a parse result and exercises every output.
pub fn check(parsed: &Parsed) {
    let source = &parsed.source;
    assert_eq!(parsed.document.range, Range::new(0, source.len()));
    parsed
        .document
        .children
        .iter()
        .for_each(|c| node(source, c));
    for d in &parsed.diagnostics {
        check_range(source, d.range, "diagnostic");
        d.related
            .iter()
            .for_each(|r| check_range(source, *r, "related range"));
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
