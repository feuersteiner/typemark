//! The HTML mapping of spec section 17: unstyled, with a `typemark-*` class
//! on every element. Only valid documents are rendered.

use crate::tree::*;

const STRUCTURAL: [&str; 4] = ["items", "layout", "table", "list"];

/// Escapes `&`, `<`, `>` and `"` (spec 17.1).
pub(crate) fn escape(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
}

struct Html {
    out: String,
}

/// The context of a block: whether it is directly in an item of a tight
/// list, the pending task item, and the list mode.
#[derive(Clone, Copy)]
struct Ctx {
    tight: bool,
    task: Option<bool>,
    radio: bool,
}

fn plain() -> Ctx {
    Ctx {
        tight: false,
        task: None,
        radio: false,
    }
}

impl Html {
    fn lit(&mut self, s: &str) {
        self.out.push_str(s);
    }

    fn esc(&mut self, s: &str) {
        escape(s, &mut self.out);
    }

    /// Newline: an LF unless the output is empty or already ends with one.
    fn cr(&mut self) {
        if !self.out.is_empty() && !self.out.ends_with('\n') {
            self.out.push('\n');
        }
    }

    fn inlines(&mut self, nodes: &[Inline]) {
        for n in nodes {
            self.inline(n);
        }
    }

    fn inline(&mut self, n: &Inline) {
        match n {
            Inline::Text { value, .. } => self.esc(value),
            Inline::SoftBreak { .. } => self.lit("\n"),
            Inline::HardBreak { .. } => self.lit("<br class=\"typemark-hard-break\" />\n"),
            Inline::Code { value, .. } => {
                self.lit("<code class=\"typemark-code\">");
                self.esc(value);
                self.lit("</code>");
            }
            Inline::Italic { children, .. } => {
                self.lit("<em class=\"typemark-italic\">");
                self.inlines(children);
                self.lit("</em>");
            }
            Inline::Bold { children, .. } => {
                self.lit("<strong class=\"typemark-bold\">");
                self.inlines(children);
                self.lit("</strong>");
            }
            Inline::Underline { children, .. } => {
                self.lit("<u class=\"typemark-underline\">");
                self.inlines(children);
                self.lit("</u>");
            }
            Inline::Link(l) => self.link(l),
            Inline::Image(i) => self.image(i),
            // Raw HTML makes a document invalid, so it is never rendered.
            Inline::HtmlInline { .. } => {}
        }
    }

    fn link(&mut self, l: &Link) {
        self.lit("<a class=\"typemark-link\" href=\"");
        self.esc(&l.destination);
        self.lit("\"");
        if let Some(t) = &l.title {
            self.lit(" title=\"");
            self.esc(t);
            self.lit("\"");
        }
        self.lit(">");
        self.inlines(&l.children);
        self.lit("</a>");
    }

    fn image(&mut self, i: &Image) {
        self.lit("<img class=\"typemark-image\" src=\"");
        self.esc(&i.src);
        self.lit("\" alt=\"");
        self.esc(i.alt.as_deref().unwrap_or(""));
        self.lit("\"");
        if let Some(w) = &i.width {
            self.lit(" width=\"");
            self.esc(w);
            self.lit("\"");
        }
        if let Some(h) = &i.height {
            self.lit(" height=\"");
            self.esc(h);
            self.lit("\"");
        }
        self.lit(" />");
    }

    fn value(&mut self, v: &Value) {
        match v {
            Value::Text { value, .. } | Value::Number { value, .. } => self.esc(value),
            Value::Boolean { value, .. } => self.lit(if *value { "true" } else { "false" }),
            Value::Markdown { children, .. } => self.inlines(children),
            Value::Link(l) => self.link(l),
            Value::Image(i) => self.image(i),
            _ => {}
        }
    }

    fn task(&mut self, checked: bool, radio: bool) {
        self.lit("<input class=\"typemark-task\" type=\"");
        self.lit(if radio { "radio" } else { "checkbox" });
        self.lit("\"");
        if checked {
            self.lit(" checked=\"\"");
        }
        self.lit(" disabled=\"\" /> ");
    }

    fn heading(&mut self, h: &Heading) {
        self.cr();
        let tag = format!("h{}", h.depth);
        self.lit(&format!("<{tag} class=\"typemark-heading\">"));
        self.inlines(&h.children);
        self.lit(&format!("</{tag}>"));
        self.cr();
    }

    fn block(&mut self, b: &Block, ctx: &mut Ctx) {
        match b {
            Block::Paragraph(p) => {
                let task = ctx.task.take();
                if ctx.tight {
                    if let Some(c) = task {
                        self.task(c, ctx.radio);
                    }
                    self.inlines(&p.children);
                } else {
                    self.cr();
                    self.lit("<p class=\"typemark-paragraph\">");
                    if let Some(c) = task {
                        self.task(c, ctx.radio);
                    }
                    self.inlines(&p.children);
                    self.lit("</p>");
                    self.cr();
                }
            }
            Block::Heading(h) => self.heading(h),
            Block::ThematicBreak { .. } => {
                self.cr();
                self.lit("<hr class=\"typemark-thematic-break\" />");
                self.cr();
            }
            Block::CodeBlock { info, value, .. } => {
                self.cr();
                self.lit("<pre class=\"typemark-code-block\"");
                if let Some(info) = info {
                    let lang = info.split([' ', '\t', '\n']).next().unwrap_or("");
                    if !lang.is_empty() {
                        self.lit(" data-language=\"");
                        self.esc(lang);
                        self.lit("\"");
                    }
                }
                self.lit("><code class=\"typemark-code-block-content\">");
                self.esc(value);
                self.lit("</code></pre>");
                self.cr();
            }
            Block::BlockQuote { children, .. } => {
                self.cr();
                self.lit("<blockquote class=\"typemark-block-quote\">");
                self.cr();
                for c in children {
                    self.block(c, &mut plain());
                }
                self.cr();
                self.lit("</blockquote>");
                self.cr();
            }
            Block::List(l) => {
                self.cr();
                if l.ordered {
                    let start = l.start.as_deref().unwrap_or("1");
                    if start == "1" {
                        self.lit("<ol class=\"typemark-list\">");
                    } else {
                        self.lit(&format!("<ol class=\"typemark-list\" start=\"{start}\">"));
                    }
                } else {
                    self.lit("<ul class=\"typemark-list\">");
                }
                self.cr();
                for item in &l.items {
                    self.lit("<li class=\"typemark-list-item\">");
                    let mut item_ctx = Ctx {
                        tight: l.tight,
                        task: item.checked,
                        radio: l.mode == Some(ListMode::Radio),
                    };
                    for c in &item.children {
                        self.block(c, &mut item_ctx);
                    }
                    self.lit("</li>");
                    self.cr();
                }
                self.cr();
                self.lit(if l.ordered { "</ol>" } else { "</ul>" });
                self.cr();
            }
            Block::HtmlBlock { .. } | Block::Definition { .. } => {}
        }
    }

    fn section(&mut self, sec: &Section) {
        self.cr();
        self.lit("<section class=\"typemark-section\">");
        self.cr();
        self.heading(&sec.heading);
        let items_type = sec
            .properties
            .iter()
            .find_map(|p| match (&p.name[..], &p.value) {
                ("items", Value::TypeName { value, .. }) => Some(value.as_str()),
                _ => None,
            });
        let data: Vec<&Property> = sec
            .properties
            .iter()
            .filter(|p| {
                !STRUCTURAL.contains(&p.name.as_str()) && Some(p.name.as_str()) != items_type
            })
            .collect();
        if !data.is_empty() {
            self.cr();
            self.lit("<dl class=\"typemark-properties\">");
            self.cr();
            for p in data {
                self.lit("<dt class=\"typemark-property-name\">");
                self.esc(&p.name);
                self.lit("</dt>");
                self.cr();
                self.lit("<dd class=\"typemark-property-value\">");
                self.value(&p.value);
                self.lit("</dd>");
                self.cr();
            }
            self.lit("</dl>");
            self.cr();
        }
        let mut subs = Vec::new();
        for c in &sec.children {
            match c {
                Node::Section(s) => subs.push(s),
                Node::Block(b) => self.block(b, &mut plain()),
                Node::Frontmatter(_) => {}
            }
        }
        let table = sec
            .properties
            .iter()
            .find(|p| p.name == "table")
            .map(|p| &p.value);
        let layout = sec
            .properties
            .iter()
            .find(|p| p.name == "layout")
            .map(|p| &p.value);
        if let Some(Value::Schema(schema)) = table {
            self.cr();
            self.lit("<table class=\"typemark-table\">");
            self.cr();
            self.lit("<thead class=\"typemark-table-head\">");
            self.cr();
            self.lit("<tr class=\"typemark-table-row\">");
            self.cr();
            for f in &schema.fields {
                self.lit("<th class=\"typemark-table-header\">");
                self.esc(&f.name);
                self.lit("</th>");
                self.cr();
            }
            self.lit("</tr>");
            self.cr();
            self.lit("</thead>");
            self.cr();
            self.lit("<tbody class=\"typemark-table-body\">");
            self.cr();
            for row in &subs {
                self.lit("<tr class=\"typemark-table-row\">");
                self.cr();
                // A row's fields are in schema order, so one walk pairs them
                // with the columns.
                let mut cells = row.fields.iter().flatten().peekable();
                for f in &schema.fields {
                    self.lit("<td class=\"typemark-table-cell\">");
                    if let Some(field) = cells.next_if(|x| x.name == f.name) {
                        self.value(&field.value);
                    }
                    self.lit("</td>");
                    self.cr();
                }
                self.lit("</tr>");
                self.cr();
            }
            self.lit("</tbody>");
            self.cr();
            self.lit("</table>");
            self.cr();
        } else if let Some(Value::Layout(l)) = layout {
            self.cr();
            match &l.mode {
                LayoutMode::Row => self.lit("<div class=\"typemark-row\">"),
                LayoutMode::Column => self.lit("<div class=\"typemark-column\">"),
                LayoutMode::Grid { columns, rows } => self.lit(&format!(
                    "<div class=\"typemark-grid\" data-columns=\"{columns}\" data-rows=\"{rows}\">"
                )),
            }
            self.cr();
            for s in subs {
                self.section(s);
            }
            self.cr();
            self.lit("</div>");
            self.cr();
        } else {
            for s in subs {
                self.section(s);
            }
        }
        self.cr();
        self.lit("</section>");
        self.cr();
    }
}

/// Renders a document as HTML. The caller checks that it is valid.
pub(crate) fn to_html(document: &Document) -> String {
    let mut h = Html { out: String::new() };
    h.lit("<article class=\"typemark-document\">");
    h.cr();
    for c in &document.children {
        match c {
            Node::Section(s) => h.section(s),
            Node::Block(b) => h.block(b, &mut plain()),
            Node::Frontmatter(_) => {}
        }
    }
    h.cr();
    h.lit("</article>");
    h.cr();
    h.out
}
