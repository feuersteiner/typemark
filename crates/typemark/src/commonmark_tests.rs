//! Runs the CommonMark 0.31.2 spec examples against the Markdown layer alone,
//! before the Typemark-specific steps (spec section 14). The examples are
//! rendered with CommonMark's reference HTML conventions, which differ from
//! Typemark's HTML mapping, so this renderer exists only here.

use crate::inlines::MetaTable;
use crate::tree::*;

/// Percent-encodes a destination as the reference renderers do (mdurl's
/// `encode`): keeps ASCII alphanumerics, `;/?:@&=+$,-_.!~*'()#` and existing
/// `%XX` escapes, and encodes everything else as UTF-8.
fn normalize_uri(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'%'
            && b.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
            && b.get(i + 2).is_some_and(u8::is_ascii_hexdigit)
        {
            out.push_str(&s[i..i + 3]);
            i += 3;
        } else if c.is_ascii_alphanumeric() || b";/?:@&=+$,-_.!~*'()#".contains(&c) {
            out.push(c as char);
            i += 1;
        } else {
            out.push_str(&format!("%{c:02X}"));
            i += 1;
        }
    }
    out
}

struct Renderer<'a> {
    out: String,
    meta: &'a MetaTable,
}

impl Renderer<'_> {
    fn cr(&mut self) {
        if !self.out.is_empty() && !self.out.ends_with('\n') {
            self.out.push('\n');
        }
    }

    fn esc(&mut self, s: &str) {
        crate::html::escape(s, &mut self.out);
    }

    fn inlines(&mut self, nodes: &[Inline]) {
        for n in nodes {
            match n {
                Inline::Text { value, .. } => self.esc(value),
                Inline::SoftBreak { .. } => self.out.push('\n'),
                Inline::HardBreak { .. } => self.out.push_str("<br />\n"),
                Inline::Code { value, .. } => {
                    self.out.push_str("<code>");
                    self.esc(value);
                    self.out.push_str("</code>");
                }
                Inline::Italic { children, .. } => {
                    self.out.push_str("<em>");
                    self.inlines(children);
                    self.out.push_str("</em>");
                }
                Inline::Bold { children, .. } => {
                    self.out.push_str("<strong>");
                    self.inlines(children);
                    self.out.push_str("</strong>");
                }
                Inline::Underline { children, .. } => {
                    self.out.push_str("<u>");
                    self.inlines(children);
                    self.out.push_str("</u>");
                }
                Inline::Link(l) => {
                    self.out.push_str("<a href=\"");
                    self.esc(&normalize_uri(&l.destination));
                    self.out.push('"');
                    if let Some(t) = &l.title {
                        self.out.push_str(" title=\"");
                        self.esc(t);
                        self.out.push('"');
                    }
                    self.out.push('>');
                    self.inlines(&l.children);
                    self.out.push_str("</a>");
                }
                Inline::Image(img) => {
                    self.out.push_str("<img src=\"");
                    self.esc(&normalize_uri(&img.src));
                    self.out.push_str("\" alt=\"");
                    self.esc(img.alt.as_deref().unwrap_or(""));
                    self.out.push('"');
                    let title = self
                        .meta
                        .get(&img.range.start)
                        .and_then(|m| m.title.clone());
                    if let Some(t) = title {
                        self.out.push_str(" title=\"");
                        self.esc(&t);
                        self.out.push('"');
                    }
                    self.out.push_str(" />");
                }
                Inline::HtmlInline { value, .. } => self.out.push_str(value),
            }
        }
    }

    fn blocks(&mut self, blocks: &[Block], tight: bool) {
        for b in blocks {
            self.block(b, tight);
        }
    }

    fn block(&mut self, b: &Block, tight: bool) {
        match b {
            Block::Paragraph(p) => {
                if tight {
                    self.inlines(&p.children);
                } else {
                    self.cr();
                    self.out.push_str("<p>");
                    self.inlines(&p.children);
                    self.out.push_str("</p>");
                    self.cr();
                }
            }
            Block::Heading(h) => {
                self.cr();
                self.out.push_str(&format!("<h{}>", h.depth));
                self.inlines(&h.children);
                self.out.push_str(&format!("</h{}>", h.depth));
                self.cr();
            }
            Block::ThematicBreak { .. } => {
                self.cr();
                self.out.push_str("<hr />");
                self.cr();
            }
            Block::BlockQuote { children, .. } => {
                self.cr();
                self.out.push_str("<blockquote>");
                self.cr();
                self.blocks(children, false);
                self.cr();
                self.out.push_str("</blockquote>");
                self.cr();
            }
            Block::List(l) => {
                self.cr();
                let tag = if l.ordered { "ol" } else { "ul" };
                match l.start.as_deref() {
                    Some(s) if s != "1" => self.out.push_str(&format!("<ol start=\"{s}\">")),
                    _ => self.out.push_str(&format!("<{tag}>")),
                }
                self.cr();
                for item in &l.items {
                    self.out.push_str("<li>");
                    self.blocks(&item.children, l.tight);
                    self.out.push_str("</li>");
                    self.cr();
                }
                self.cr();
                self.out.push_str(&format!("</{tag}>"));
                self.cr();
            }
            Block::CodeBlock { info, value, .. } => {
                self.cr();
                self.out.push_str("<pre><code");
                if let Some(info) = info {
                    let word = info.split(|c: char| c.is_whitespace()).next().unwrap_or("");
                    if !word.is_empty() {
                        self.out.push_str(" class=\"language-");
                        self.esc(word);
                        self.out.push('"');
                    }
                }
                self.out.push('>');
                self.esc(value);
                self.out.push_str("</code></pre>");
                self.cr();
            }
            Block::HtmlBlock { value, .. } => {
                self.cr();
                self.out.push_str(value);
                self.cr();
            }
            Block::Definition { .. } => {}
        }
    }
}

fn render(markdown: &str) -> String {
    let (blocks, meta) = crate::analyze::commonmark_blocks(markdown);
    let mut r = Renderer {
        out: String::new(),
        meta: &meta,
    };
    r.blocks(&blocks, false);
    r.out
}

#[test]
fn commonmark_spec_examples() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/data/commonmark-0.31.2.json"
    );
    let json: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let examples = json.as_array().unwrap();
    let mut failed = Vec::new();
    for ex in examples {
        let md = ex["markdown"].as_str().unwrap();
        let expected = ex["html"].as_str().unwrap();
        let actual = render(md);
        if actual != expected {
            failed.push(format!(
                "example {} ({}):\n--- markdown\n{md:?}\n--- expected\n{expected:?}\n--- actual\n{actual:?}",
                ex["example"], ex["section"]
            ));
        }
    }
    assert_eq!(examples.len(), 652);
    assert!(
        failed.is_empty(),
        "{} of {} CommonMark examples fail:\n{}",
        failed.len(),
        examples.len(),
        failed.join("\n\n")
    );
}
