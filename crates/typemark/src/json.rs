//! The JSON output (spec section 15), serialised exactly as ECMAScript's
//! `JSON.stringify(output, null, 2)` followed by one LF.

use crate::diagnostic::Diagnostic;
use crate::tree::*;

enum J {
    Null,
    Bool(bool),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(&'static str, J)>),
}

fn s(v: &str) -> J {
    J::Str(v.to_string())
}

fn opt(v: &Option<String>) -> J {
    v.as_deref().map_or(J::Null, s)
}

fn range(r: Range) -> J {
    J::Obj(vec![
        ("start", J::Str(r.start.to_string())),
        ("end", J::Str(r.end.to_string())),
    ])
}

fn node(ty: &str, r: Range, mut rest: Vec<(&'static str, J)>) -> J {
    let mut members = vec![("type", s(ty)), ("range", range(r))];
    members.append(&mut rest);
    J::Obj(members)
}

fn inlines(v: &[Inline]) -> J {
    J::Arr(v.iter().map(inline).collect())
}

fn inline(n: &Inline) -> J {
    match n {
        Inline::Text { range, value } => node("text", *range, vec![("value", s(value))]),
        Inline::SoftBreak { range } => node("soft-break", *range, vec![]),
        Inline::HardBreak { range } => node("hard-break", *range, vec![]),
        Inline::Code { range, value } => node("code", *range, vec![("value", s(value))]),
        Inline::Italic { range, children } => {
            node("italic", *range, vec![("children", inlines(children))])
        }
        Inline::Bold { range, children } => {
            node("bold", *range, vec![("children", inlines(children))])
        }
        Inline::Underline { range, children } => {
            node("underline", *range, vec![("children", inlines(children))])
        }
        Inline::Link(l) => link(l),
        Inline::Image(i) => image(i),
        Inline::HtmlInline { range, value } => {
            node("html-inline", *range, vec![("value", s(value))])
        }
    }
}

fn link(l: &Link) -> J {
    node(
        "link",
        l.range,
        vec![
            ("destination", s(&l.destination)),
            ("title", opt(&l.title)),
            ("children", inlines(&l.children)),
        ],
    )
}

fn image(i: &Image) -> J {
    node(
        "image",
        i.range,
        vec![
            ("src", s(&i.src)),
            ("alt", opt(&i.alt)),
            ("width", opt(&i.width)),
            ("height", opt(&i.height)),
        ],
    )
}

fn heading(h: &Heading) -> J {
    node(
        "heading",
        h.range,
        vec![
            ("depth", J::Str(h.depth.to_string())),
            ("children", inlines(&h.children)),
        ],
    )
}

fn blocks(v: &[Block]) -> J {
    J::Arr(v.iter().map(block).collect())
}

fn block(b: &Block) -> J {
    match b {
        Block::Paragraph(p) => node(
            "paragraph",
            p.range,
            vec![("children", inlines(&p.children))],
        ),
        Block::Heading(h) => heading(h),
        Block::ThematicBreak { range } => node("thematic-break", *range, vec![]),
        Block::BlockQuote { range, children } => {
            node("block-quote", *range, vec![("children", blocks(children))])
        }
        Block::List(l) => node(
            "list",
            l.range,
            vec![
                ("ordered", J::Bool(l.ordered)),
                ("start", opt(&l.start)),
                ("tight", J::Bool(l.tight)),
                ("mode", l.mode.map_or(J::Null, |m| s(m.as_str()))),
                (
                    "children",
                    J::Arr(
                        l.items
                            .iter()
                            .map(|i| {
                                node(
                                    "list-item",
                                    i.range,
                                    vec![
                                        ("checked", i.checked.map_or(J::Null, J::Bool)),
                                        ("children", blocks(&i.children)),
                                    ],
                                )
                            })
                            .collect(),
                    ),
                ),
            ],
        ),
        Block::CodeBlock { range, info, value } => node(
            "code-block",
            *range,
            vec![("info", opt(info)), ("value", s(value))],
        ),
        Block::HtmlBlock { range, value } => node("html-block", *range, vec![("value", s(value))]),
        Block::Definition {
            range,
            label,
            destination,
            title,
        } => node(
            "definition",
            *range,
            vec![
                ("label", s(label)),
                ("destination", s(destination)),
                ("title", opt(title)),
            ],
        ),
    }
}

fn value(v: &Value) -> J {
    match v {
        Value::Text { range, value } => node("text-value", *range, vec![("value", s(value))]),
        Value::Markdown { range, children } => node(
            "markdown-value",
            *range,
            vec![("children", inlines(children))],
        ),
        Value::Number { range, value } => node("number-value", *range, vec![("value", s(value))]),
        Value::Boolean { range, value } => {
            node("boolean-value", *range, vec![("value", J::Bool(*value))])
        }
        Value::Link(l) => link(l),
        Value::Image(i) => image(i),
        Value::TypeName { range, value } => node("type-name", *range, vec![("value", s(value))]),
        Value::Schema(schema) => node(
            "schema",
            schema.range,
            vec![(
                "fields",
                J::Arr(
                    schema
                        .fields
                        .iter()
                        .map(|f| {
                            node(
                                "field-declaration",
                                f.range,
                                vec![
                                    ("name", s(&f.name)),
                                    ("optional", J::Bool(f.optional)),
                                    ("fieldType", s(f.field_type.as_str())),
                                    (
                                        "rules",
                                        J::Arr(f.rules.iter().map(|r| s(r.as_str())).collect()),
                                    ),
                                ],
                            )
                        })
                        .collect(),
                ),
            )],
        ),
        Value::Layout(l) => {
            let (mode, columns, rows) = match &l.mode {
                LayoutMode::Row => ("row", J::Null, J::Null),
                LayoutMode::Column => ("column", J::Null, J::Null),
                LayoutMode::Grid { columns, rows } => ("grid", s(columns), s(rows)),
            };
            node(
                "layout",
                l.range,
                vec![("mode", s(mode)), ("columns", columns), ("rows", rows)],
            )
        }
        Value::ListMode { range, value } => {
            node("list-mode", *range, vec![("value", s(value.as_str()))])
        }
        Value::Invalid { range, raw } => node("invalid-value", *range, vec![("raw", s(raw))]),
    }
}

fn child(n: &Node) -> J {
    match n {
        Node::Section(sec) => section(sec),
        Node::Frontmatter(f) => node("frontmatter", f.range, vec![("value", s(&f.value))]),
        Node::Block(b) => block(b),
    }
}

fn section(sec: &Section) -> J {
    node(
        "section",
        sec.range,
        vec![
            ("depth", J::Str(sec.depth.to_string())),
            ("title", s(&sec.title)),
            ("heading", heading(&sec.heading)),
            (
                "properties",
                J::Arr(
                    sec.properties
                        .iter()
                        .map(|p| {
                            node(
                                "property",
                                p.range,
                                vec![("name", s(&p.name)), ("value", value(&p.value))],
                            )
                        })
                        .collect(),
                ),
            ),
            (
                "fields",
                match &sec.fields {
                    None => J::Null,
                    Some(fields) => J::Arr(
                        fields
                            .iter()
                            .map(|f| {
                                node(
                                    "field",
                                    f.range,
                                    vec![("name", s(&f.name)), ("value", value(&f.value))],
                                )
                            })
                            .collect(),
                    ),
                },
            ),
            ("children", J::Arr(sec.children.iter().map(child).collect())),
        ],
    )
}

fn diagnostic(d: &Diagnostic) -> J {
    J::Obj(vec![
        ("code", s(d.code.as_str())),
        ("severity", s(d.severity.as_str())),
        ("message", s(&d.message)),
        ("range", range(d.range)),
        (
            "related",
            J::Arr(d.related.iter().map(|r| range(*r)).collect()),
        ),
    ])
}

/// Serialises the JSON output of a document.
pub(crate) fn to_json(document: &Document, diagnostics: &[Diagnostic]) -> String {
    let root = J::Obj(vec![
        (
            "document",
            node(
                "document",
                document.range,
                vec![(
                    "children",
                    J::Arr(document.children.iter().map(child).collect()),
                )],
            ),
        ),
        (
            "diagnostics",
            J::Arr(diagnostics.iter().map(diagnostic).collect()),
        ),
    ]);
    let mut out = String::new();
    write(&root, 0, &mut out);
    out.push('\n');
    out
}

fn indent(level: usize, out: &mut String) {
    for _ in 0..level {
        out.push_str("  ");
    }
}

fn write(v: &J, level: usize, out: &mut String) {
    match v {
        J::Null => out.push_str("null"),
        J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        J::Str(text) => write_string(text, out),
        J::Arr(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push_str("[\n");
            for (k, item) in items.iter().enumerate() {
                indent(level + 1, out);
                write(item, level + 1, out);
                if k + 1 < items.len() {
                    out.push(',');
                }
                out.push('\n');
            }
            indent(level, out);
            out.push(']');
        }
        J::Obj(members) => {
            if members.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push_str("{\n");
            for (k, (key, item)) in members.iter().enumerate() {
                indent(level + 1, out);
                write_string(key, out);
                out.push_str(": ");
                write(item, level + 1, out);
                if k + 1 < members.len() {
                    out.push(',');
                }
                out.push('\n');
            }
            indent(level, out);
            out.push('}');
        }
    }
}

fn write_string(text: &str, out: &mut String) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}
