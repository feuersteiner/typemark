//! Regression tests for defects found in review, with inline inputs.

use typemark::{Block, Code, Node, Options, Parsed, Range};

#[path = "support/invariants.rs"]
mod invariants;

fn parse(src: &str) -> Parsed {
    let parsed = typemark::parse(src.as_bytes(), &Options::default());
    invariants::check(&parsed);
    parsed
}

fn body(parsed: &Parsed) -> Vec<&Block> {
    let Some(Node::Section(s)) = parsed.document.children.first() else {
        panic!("expected a title section");
    };
    s.children
        .iter()
        .filter_map(|c| match c {
            Node::Block(b) => Some(b),
            _ => None,
        })
        .collect()
}

/// The deepest container depth (MD-10), counting a list and its item as two
/// levels, and the paragraph texts found at that depth.
fn deepest(blocks: &[&Block], depth: usize, best: &mut (usize, Vec<String>)) {
    for b in blocks {
        match b {
            Block::BlockQuote { children, .. } => {
                visit(children, depth + 1, best);
            }
            Block::List(l) => {
                for item in &l.items {
                    visit(&item.children, depth + 2, best);
                }
            }
            Block::Paragraph(p) => {
                let text: String = p
                    .children
                    .iter()
                    .map(|i| match i {
                        typemark::Inline::Text { value, .. } => value.as_str(),
                        _ => "/",
                    })
                    .collect();
                if depth > best.0 {
                    *best = (depth, vec![text]);
                } else if depth == best.0 {
                    best.1.push(text);
                }
            }
            _ => {}
        }
    }
}

fn visit(children: &[Block], depth: usize, best: &mut (usize, Vec<String>)) {
    let refs: Vec<&Block> = children.iter().collect();
    deepest(&refs, depth, best);
}

fn deepest_of(src: &str) -> (usize, Vec<String>) {
    let parsed = parse(src);
    let mut best = (0, Vec::new());
    deepest(&body(&parsed), 0, &mut best);
    best
}

/// MD-10: a block quote that interrupts a paragraph gets the paragraph's
/// parent as its parent, so the limit is checked one level shallower.
#[test]
fn block_quote_after_paragraph_reaches_depth_64() {
    let src = format!("# T\n\n{} para\n{} foo\n", ">".repeat(63), ">".repeat(64));
    assert_eq!(deepest_of(&src), (64, vec!["foo".to_string()]));
    // One more `>` is still refused: the 65th is text in the 64th quote.
    let src = format!("# T\n\n{} para\n{} foo\n", ">".repeat(64), ">".repeat(65));
    assert_eq!(
        deepest_of(&src),
        (64, vec!["para\n> foo".replace('\n', "/")])
    );
}

/// MD-10: a list item that interrupts a paragraph in an item opens a new
/// list beside the paragraph, not inside it.
#[test]
fn list_item_after_paragraph_reaches_depth_64() {
    let src = format!("# T\n\n{}para\n{}- foo\n", "- ".repeat(31), " ".repeat(62));
    let (depth, texts) = deepest_of(&src);
    assert_eq!(depth, 64);
    assert_eq!(texts, ["foo"]);
}

/// 15.2, MD-8: when definitions take a paragraph's whole content at a failed
/// setext underline, the paragraph starts again at the underline.
#[test]
fn paragraph_after_definitions_at_setext_underline() {
    let parsed = parse("# T\n\n[a]: https://x.example\n===\n");
    let ranges: Vec<Range> = body(&parsed).iter().map(|b| b.range()).collect();
    assert_eq!(ranges, [Range::new(5, 27), Range::new(28, 31)]);

    let parsed = parse("# T\n\n[a]: https://x.example\n===\nx|y\n-|-\n");
    let pipe: Vec<Range> = parsed
        .diagnostics
        .iter()
        .filter(|d| d.code == Code::PipeTable)
        .map(|d| d.range)
        .collect();
    assert_eq!(pipe, [Range::new(28, 39)]);
}

/// MD-17: only literal spaces before a line ending leave the text.
#[test]
fn decoded_spaces_before_line_endings_stay_text() {
    let parsed = parse("# T\n\na&#32;\nb &#32;  \nc\n");
    let Block::Paragraph(p) = body(&parsed)[0] else {
        panic!("expected a paragraph");
    };
    let kinds: Vec<String> = p
        .children
        .iter()
        .map(|i| match i {
            typemark::Inline::Text { value, range } => {
                format!("{value:?}@{}-{}", range.start, range.end)
            }
            typemark::Inline::SoftBreak { range } => format!("soft@{}-{}", range.start, range.end),
            typemark::Inline::HardBreak { range } => format!("hard@{}-{}", range.start, range.end),
            other => format!("{other:?}"),
        })
        .collect();
    assert_eq!(
        kinds,
        [
            "\"a \"@5-11",
            "soft@11-12",
            "\"b  \"@12-19",
            "hard@19-22",
            "\"c\"@22-23"
        ]
    );
}
