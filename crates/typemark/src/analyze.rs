//! The Typemark layer (spec sections 3 to 13): from the CommonMark block tree
//! to the typed tree, with sections, properties, schemas, fields, rules,
//! layout, list modes, and reference checks.

use std::collections::HashMap;

use crate::blocks::{self, BlockTree, Kind, DOC, NONE};
use crate::diagnostic::{Code, Diagnostic};
use crate::grammar::{self, LayoutSyntax};
use crate::inlines::{parse_inlines, title_text, MapEntry, MetaTable, RefMap, RefTarget};
use crate::source::{line_of, Line};
use crate::tree::*;
use crate::References;

/// A paragraph's content before inline parsing, kept for task markers
/// (LST-2) and pipe tables (MD-2), by the paragraph's start offset.
struct RawParagraph {
    content: String,
    map: Vec<MapEntry>,
}

struct Ctx<'a> {
    text: &'a str,
    lines: &'a [Line],
    refmap: RefMap,
    meta: MetaTable,
    raws: HashMap<usize, RawParagraph>,
    diags: Vec<Diagnostic>,
    references: &'a References<'a>,
    unchecked: bool,
    typemark: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Role {
    Document,
    Item,
    Row,
    Plain,
}

const STRUCTURAL: [&str; 4] = ["items", "layout", "table", "list"];
const RESERVED_PROPERTIES: [&str; 3] = ["title", "desc", "version"];
const RESERVED_TYPES: [&str; 7] = [
    "items", "layout", "table", "list", "title", "desc", "version",
];
const RESERVED_FIELDS: [&str; 5] = ["items", "layout", "table", "list", "version"];

/// The link reference definitions by label. When labels match, the first
/// definition in the document wins (§4.7), whichever step of block parsing
/// found it.
fn reference_map(tree: &BlockTree) -> RefMap {
    let mut refmap = RefMap::new();
    let mut order: Vec<&blocks::RefDef> = tree.refs.iter().collect();
    order.sort_by_key(|r| r.start);
    for r in order {
        refmap.entry(r.key.clone()).or_insert_with(|| RefTarget {
            destination: r.destination.clone(),
            title: r.title.clone(),
        });
    }
    refmap
}

/// Builds and validates the document from the decoded source text.
pub(crate) fn analyze(
    text: &str,
    lines: &[Line],
    references: &References<'_>,
    diags: Vec<Diagnostic>,
) -> (Document, Vec<Diagnostic>) {
    let tree = blocks::parse_blocks(text, lines, true);
    let refmap = reference_map(&tree);
    let mut ctx = Ctx {
        text,
        lines,
        refmap,
        meta: MetaTable::new(),
        raws: HashMap::new(),
        diags,
        references,
        unchecked: false,
        typemark: true,
    };
    let document = ctx.document(&tree);
    if ctx.unchecked {
        ctx.diags.push(Diagnostic::new(
            Code::ReferenceCheckIncomplete,
            Range::new(0, 0),
        ));
    }
    (document, ctx.diags)
}

/// Parses plain CommonMark (no Typemark layer) into blocks, for running the
/// CommonMark spec examples.
#[cfg(test)]
pub(crate) fn commonmark_blocks(text: &str) -> (Vec<Block>, MetaTable) {
    let lines = crate::source::split_lines(text);
    let tree = blocks::parse_blocks(text, &lines, false);
    let refmap = reference_map(&tree);
    let references = References::Unchecked;
    let mut ctx = Ctx {
        text,
        lines: &lines,
        refmap,
        meta: MetaTable::new(),
        raws: HashMap::new(),
        diags: Vec::new(),
        references: &references,
        unchecked: false,
        typemark: false,
    };
    let blocks = ctx.convert_children(&tree, DOC);
    (blocks, ctx.meta)
}

/// An intermediate section: properties parsed, children not yet nested.
struct Built {
    depth: u8,
    heading: Heading,
    properties: Vec<Property>,
    children: Vec<Child>,
}

enum Child {
    Section(usize),
    Block(Block),
}

impl Ctx<'_> {
    fn diag(&mut self, d: Diagnostic) {
        self.diags.push(d);
    }

    fn line_end(&self, line: usize) -> usize {
        self.lines.get(line).map_or(self.text.len(), |l| l.end)
    }

    fn inlines(&mut self, content: &str, map: &[MapEntry]) -> Vec<Inline> {
        parse_inlines(content, map, &self.refmap, self.typemark, &mut self.meta)
    }

    /// Parses a single-line value as inline content (spec 3.2).
    fn value_inlines(&mut self, value: &str, start: usize) -> Vec<Inline> {
        let map: Vec<MapEntry> = (0..value.len())
            .map(|j| MapEntry {
                s: start + j,
                w: 1,
                nl: false,
            })
            .collect();
        self.inlines(value, &map)
    }

    // ---- conversion of the block tree

    fn convert_children(&mut self, tree: &BlockTree, parent: usize) -> Vec<Block> {
        let mut out = Vec::new();
        let mut c = tree.blocks[parent].first_child;
        while c != NONE {
            out.push(self.convert(tree, c));
            c = tree.blocks[c].next;
        }
        out
    }

    fn convert_heading(&mut self, tree: &BlockTree, id: usize) -> Heading {
        let b = &tree.blocks[id];
        Heading {
            range: Range::new(b.start_off, self.line_end(b.last_line)),
            depth: b.level,
            children: self.inlines(&b.content, &b.map),
        }
    }

    fn convert(&mut self, tree: &BlockTree, id: usize) -> Block {
        let b = &tree.blocks[id];
        let range = Range::new(b.start_off, self.line_end(b.last_line));
        match b.kind {
            Kind::Paragraph => {
                let children = self.inlines(&b.content, &b.map);
                self.raws.insert(
                    b.start_off,
                    RawParagraph {
                        content: b.content.clone(),
                        map: b.map.clone(),
                    },
                );
                Block::Paragraph(Paragraph { range, children })
            }
            Kind::Heading => Block::Heading(self.convert_heading(tree, id)),
            Kind::ThematicBreak => Block::ThematicBreak { range },
            Kind::BlockQuote => Block::BlockQuote {
                range,
                children: self.convert_children(tree, id),
            },
            Kind::List => {
                let mut items = Vec::new();
                let mut c = b.first_child;
                while c != NONE {
                    let item = &tree.blocks[c];
                    items.push(ListItem {
                        range: Range::new(item.start_off, self.line_end(item.last_line)),
                        checked: None,
                        children: self.convert_children(tree, c),
                    });
                    c = item.next;
                }
                Block::List(List {
                    range,
                    ordered: b.list.ordered,
                    start: b.list.ordered.then(|| b.list.start.to_string()),
                    tight: b.list.tight,
                    mode: None,
                    items,
                })
            }
            Kind::CodeBlock => Block::CodeBlock {
                range,
                info: if b.fenced { b.info.clone() } else { None },
                value: b.literal.clone(),
            },
            Kind::HtmlBlock => Block::HtmlBlock {
                range,
                value: b.literal.clone(),
            },
            Kind::Definition => Block::Definition {
                range: Range::new(b.start_off, b.end_off),
                label: b.label.clone(),
                destination: b.destination.clone(),
                title: b.title.clone(),
            },
            // Items are converted with their list; the document is the root.
            Kind::Item | Kind::Document => Block::Paragraph(Paragraph {
                range,
                children: Vec::new(),
            }),
        }
    }

    // ---- document and sections

    fn document(&mut self, tree: &BlockTree) -> Document {
        let mut children: Vec<Node> = Vec::new();
        let mut content_start = 0;
        if let Some(end) = tree.frontmatter_end {
            let mut value = String::new();
            for l in &self.lines[1..end] {
                value.push_str(&self.text[l.start..l.end]);
                value.push('\n');
            }
            let range = Range::new(0, self.lines[end].end);
            children.push(Node::Frontmatter(Frontmatter { range, value }));
            self.diag(Diagnostic::new(Code::Frontmatter, range));
            content_start = self.lines[end].end + self.lines[end].ending;
        }

        let mut props_by_heading: HashMap<usize, Vec<usize>> = HashMap::new();
        for &(heading, line) in &tree.prop_lines {
            props_by_heading.entry(heading).or_default().push(line);
        }

        // Build sections from the top-level blocks (SEC-1).
        let mut built: Vec<Built> = Vec::new();
        let mut top: Vec<Child> = Vec::new();
        let mut stack: Vec<usize> = Vec::new();
        let mut c = tree.blocks[DOC].first_child;
        while c != NONE {
            let b = &tree.blocks[c];
            if b.kind == Kind::Heading {
                let depth = b.level;
                while stack.last().is_some_and(|&s| built[s].depth >= depth) {
                    stack.pop();
                }
                let heading = self.convert_heading(tree, c);
                let properties = props_by_heading
                    .get(&c)
                    .map(|ls| ls.iter().map(|&l| self.parse_property(l)).collect())
                    .unwrap_or_default();
                built.push(Built {
                    depth,
                    heading,
                    properties,
                    children: Vec::new(),
                });
                let id = built.len() - 1;
                match stack.last() {
                    Some(&p) => built[p].children.push(Child::Section(id)),
                    None => top.push(Child::Section(id)),
                }
                stack.push(id);
            } else {
                let block = self.convert(tree, c);
                match stack.last() {
                    Some(&p) => built[p].children.push(Child::Block(block)),
                    None => top.push(Child::Block(block)),
                }
            }
            c = tree.blocks[c].next;
        }

        // DOC-1, DOC-3
        let titles: Vec<usize> = top
            .iter()
            .filter_map(|c| match c {
                Child::Section(s) if built[*s].depth == 1 => Some(*s),
                _ => None,
            })
            .collect();
        match titles.first() {
            None => self.diag(Diagnostic::new(Code::MissingTitle, Range::new(0, 0))),
            Some(&t) => {
                let start = built[t].heading.range.start;
                let line_start = self
                    .lines
                    .get(line_of(self.lines, start))
                    .map_or(0, |l| l.start);
                if line_start > content_start {
                    self.diag(Diagnostic::new(
                        Code::ContentBeforeTitle,
                        Range::new(content_start, line_start),
                    ));
                }
                let title_range = built[t].heading.range;
                for &extra in &titles[1..] {
                    let r = built[extra].heading.range;
                    self.diag(Diagnostic::new(Code::DuplicateTitle, r).related(title_range));
                }
            }
        }

        // PROP-1, PROP-2
        let prop_line_set: std::collections::HashSet<usize> =
            tree.prop_lines.iter().map(|&(_, l)| l).collect();
        let fm_end = tree.frontmatter_end;
        for (l, line) in self.lines.iter().enumerate() {
            if fm_end.is_some_and(|e| l <= e) || prop_line_set.contains(&l) || tree.literal_lines[l]
            {
                continue;
            }
            if grammar::property_prefix(&self.text[line.start..line.end]) {
                self.diags.push(Diagnostic::new(
                    Code::MisplacedProperty,
                    Range::new(line.start, line.end),
                ));
            }
        }
        for &l in &tree.blank_required {
            let line = self.lines[l];
            self.diag(Diagnostic::new(
                Code::BlankLineRequired,
                Range::new(line.start, line.end),
            ));
        }

        // Nest the sections, then analyse them.
        let mut slots: Vec<Option<Built>> = built.into_iter().map(Some).collect();
        for child in top {
            children.push(match child {
                Child::Section(s) => Node::Section(assemble(&mut slots, s)),
                Child::Block(b) => Node::Block(b),
            });
        }
        for child in &mut children {
            if let Node::Section(s) = child {
                let role = if s.depth == 1 {
                    Role::Document
                } else {
                    Role::Plain
                };
                self.analyze_section(s, role, None);
            }
        }
        for child in &children {
            if let Node::Section(s) = child {
                self.check_headings(s, None);
            }
        }
        self.check_nodes(&children);
        for child in &mut children {
            if let Node::Section(s) = child {
                fix_range(s);
            }
        }
        Document {
            range: Range::new(0, self.text.len()),
            children,
        }
    }

    /// PROP-3: a valid property gets a `text-value` holding its value, which
    /// later rules replace; an invalid one gets its `invalid-value`.
    fn parse_property(&mut self, l: usize) -> Property {
        let line = self.lines[l];
        let text = &self.text[line.start..line.end];
        let range = Range::new(line.start, line.end);
        let colon = text.find(':');
        let name = match colon {
            Some(c) => text[1..c].to_string(),
            None => text[1..].to_string(),
        };
        if let Some((i, j)) = grammar::property_line(text) {
            return Property {
                range,
                name,
                value: Value::Text {
                    range: Range::new(line.start + i, line.start + j),
                    value: text[i..j].to_string(),
                },
            };
        }
        self.diag(Diagnostic::new(Code::InvalidProperty, range));
        let (raw, vr) = match colon {
            Some(c) => {
                let after = &text[c + 1..];
                let lead = after.len() - after.trim_start_matches([' ', '\t']).len();
                let value = after.trim_matches([' ', '\t']);
                if value.is_empty() {
                    (String::new(), Range::new(line.end, line.end))
                } else {
                    let s = line.start + c + 1 + lead;
                    (value.to_string(), Range::new(s, s + value.len()))
                }
            }
            None => (String::new(), Range::new(line.end, line.end)),
        };
        Property {
            range,
            name,
            value: Value::Invalid { range: vr, raw },
        }
    }

    fn analyze_section(
        &mut self,
        sec: &mut Section,
        role: Role,
        parent_schema: Option<&SchemaIndex>,
    ) {
        let n = sec.properties.len();
        // A property is syntactically valid when PROP-3 gave it a text value.
        let valid: Vec<bool> = sec
            .properties
            .iter()
            .map(|p| matches!(p.value, Value::Text { .. }))
            .collect();
        let mut ignored = vec![false; n];
        let mut decided = vec![false; n];
        let mut first: HashMap<String, usize> = HashMap::new();
        for i in 0..n {
            if !valid[i] {
                continue;
            }
            let p = &sec.properties[i];
            if let Some(&f) = first.get(&p.name) {
                let d = Diagnostic::new(Code::DuplicateProperty, p.range)
                    .related(sec.properties[f].range);
                self.diag(d);
                ignored[i] = true;
                continue;
            }
            first.insert(p.name.clone(), i);
            if RESERVED_PROPERTIES.contains(&p.name.as_str()) {
                self.diag(Diagnostic::new(Code::ReservedProperty, p.range));
                ignored[i] = true;
            }
        }
        let live = |name: &str, ignored: &[bool]| first.get(name).copied().filter(|&i| !ignored[i]);
        let text_of = |p: &Property| match &p.value {
            Value::Text { range, value } => (value.clone(), *range),
            _ => (String::new(), p.range),
        };

        let mut schema: Option<Schema> = None;
        let mut table_schema: Option<Schema> = None;
        let mut table_live = false;
        let mut layout: Option<(Layout, Range)> = None;
        let mut mode: Option<(ListMode, Range)> = None;
        let mut schema_prop: Option<String> = None;

        if role == Role::Row {
            for name in ["items", "table", "layout", "list"] {
                if let Some(i) = live(name, &ignored) {
                    self.diag(Diagnostic::new(
                        Code::TableRowContent,
                        sec.properties[i].range,
                    ));
                    ignored[i] = true;
                    if name == "items" {
                        let (v, _) = text_of(&sec.properties[i]);
                        if valid_type_name(&v, role, parent_schema) {
                            if let Some(sp) = live(&v, &ignored) {
                                ignored[sp] = true;
                                schema_prop = Some(v);
                            }
                        }
                    }
                }
            }
        } else {
            if let Some(i) = live("table", &ignored) {
                if sec.depth == 6 {
                    self.diag(Diagnostic::new(
                        Code::DeclarationAtDepthSix,
                        sec.properties[i].range,
                    ));
                    ignored[i] = true;
                } else {
                    table_live = true;
                    decided[i] = true;
                    let (v, vr) = text_of(&sec.properties[i]);
                    match self.parse_schema(&v, vr) {
                        Some(s) => {
                            sec.properties[i].value = Value::Schema(s.clone());
                            table_schema = Some(s);
                        }
                        None => sec.properties[i].value = Value::Invalid { range: vr, raw: v },
                    }
                }
            }
            if let Some(i) = live("items", &ignored) {
                let (v, vr) = text_of(&sec.properties[i]);
                let conflict = if sec.depth == 6 {
                    Some(Code::DeclarationAtDepthSix)
                } else if table_live {
                    Some(Code::ConflictingDeclarations)
                } else {
                    None
                };
                if let Some(code) = conflict {
                    self.diag(Diagnostic::new(code, sec.properties[i].range));
                    ignored[i] = true;
                    if valid_type_name(&v, role, parent_schema) {
                        if let Some(sp) = live(&v, &ignored) {
                            ignored[sp] = true;
                            schema_prop = Some(v);
                        }
                    }
                } else {
                    decided[i] = true;
                    if !valid_type_name(&v, role, parent_schema) {
                        self.diag(Diagnostic::new(
                            Code::InvalidTypeName,
                            sec.properties[i].range,
                        ));
                        sec.properties[i].value = Value::Invalid { range: vr, raw: v };
                    } else {
                        sec.properties[i].value = Value::TypeName {
                            range: vr,
                            value: v.clone(),
                        };
                        schema_prop = Some(v.clone());
                        match live(&v, &ignored) {
                            None => self.diag(Diagnostic::new(
                                Code::MissingSchema,
                                sec.properties[i].range,
                            )),
                            Some(sp) => {
                                decided[sp] = true;
                                let (sv, svr) = text_of(&sec.properties[sp]);
                                match self.parse_schema(&sv, svr) {
                                    Some(s) => {
                                        sec.properties[sp].value = Value::Schema(s.clone());
                                        schema = Some(s);
                                    }
                                    None => {
                                        sec.properties[sp].value = Value::Invalid {
                                            range: svr,
                                            raw: sv,
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if let Some(i) = live("layout", &ignored) {
                if table_live {
                    self.diag(Diagnostic::new(
                        Code::ConflictingDeclarations,
                        sec.properties[i].range,
                    ));
                    ignored[i] = true;
                } else {
                    decided[i] = true;
                    let (v, vr) = text_of(&sec.properties[i]);
                    let mode = match grammar::layout_value(&v) {
                        Some(LayoutSyntax::Row) => Some(LayoutMode::Row),
                        Some(LayoutSyntax::Column) => Some(LayoutMode::Column),
                        Some(LayoutSyntax::Grid(x, y)) => Some(LayoutMode::Grid {
                            columns: x.to_string(),
                            rows: y.to_string(),
                        }),
                        None => None,
                    };
                    match mode {
                        Some(mode) => {
                            let l = Layout { range: vr, mode };
                            sec.properties[i].value = Value::Layout(l.clone());
                            layout = Some((l, sec.properties[i].range));
                        }
                        None => {
                            self.diag(Diagnostic::new(Code::InvalidLayout, vr));
                            sec.properties[i].value = Value::Invalid { range: vr, raw: v };
                        }
                    }
                }
            }
            if let Some(i) = live("list", &ignored) {
                if table_live {
                    self.diag(Diagnostic::new(
                        Code::ConflictingDeclarations,
                        sec.properties[i].range,
                    ));
                    ignored[i] = true;
                } else {
                    decided[i] = true;
                    let (v, vr) = text_of(&sec.properties[i]);
                    let m = match v.as_str() {
                        "check" => Some(ListMode::Check),
                        "radio" => Some(ListMode::Radio),
                        _ => None,
                    };
                    match m {
                        Some(m) => {
                            sec.properties[i].value = Value::ListMode {
                                range: vr,
                                value: m,
                            };
                            mode = Some((m, sec.properties[i].range));
                        }
                        None => {
                            self.diag(Diagnostic::new(Code::InvalidListMode, vr));
                            sec.properties[i].value = Value::Invalid { range: vr, raw: v };
                        }
                    }
                }
            }
        }

        // Data properties (6.3).
        let mut data: HashMap<String, usize> = HashMap::new();
        for i in 0..n {
            if !valid[i] || ignored[i] || decided[i] {
                continue;
            }
            let name = sec.properties[i].name.clone();
            if STRUCTURAL.contains(&name.as_str()) || schema_prop.as_deref() == Some(name.as_str())
            {
                continue;
            }
            match role {
                Role::Document => {
                    if name != "author" {
                        self.diag(Diagnostic::new(
                            Code::UnknownDocumentProperty,
                            sec.properties[i].range,
                        ));
                    }
                }
                Role::Item | Role::Row => {
                    let decl = parent_schema.and_then(|x| x.get(&name));
                    match decl {
                        None => {
                            self.diag(Diagnostic::new(
                                Code::UndeclaredField,
                                sec.properties[i].range,
                            ));
                        }
                        Some(decl) => {
                            let (v, vr) = text_of(&sec.properties[i]);
                            sec.properties[i].value = self.typed_value(decl.field_type, v, vr);
                            data.insert(name, i);
                        }
                    }
                }
                Role::Plain => {}
            }
        }

        // Fields of items and rows (SCH-3 to SCH-5), rules (section 9). The
        // work per item is proportional to what it supplies and to the
        // diagnostics it gets, not to the size of the schema.
        if let (Role::Item | Role::Row, Some(ps)) = (role, parent_schema) {
            let mut supplied: Vec<(usize, Field)> = Vec::new();
            let mut desc_para: Option<Range> = None;
            if let Some(&ti) = ps.by_name.get("title") {
                if !sec.title.is_empty() {
                    let hk = &sec.heading.children;
                    let tr = match (hk.first(), hk.last()) {
                        (Some(a), Some(b)) => Range::new(a.range().start, b.range().end),
                        _ => sec.heading.range,
                    };
                    supplied.push((
                        ti,
                        Field {
                            range: sec.heading.range,
                            name: "title".to_string(),
                            value: Value::Text {
                                range: tr,
                                value: sec.title.clone(),
                            },
                        },
                    ));
                }
            }
            if let Some(&di) = ps.by_name.get("desc") {
                let para = sec.children.iter().find_map(|c| match c {
                    Node::Block(Block::Paragraph(p)) if !title_text(&p.children).is_empty() => {
                        Some(p)
                    }
                    _ => None,
                });
                match para {
                    Some(p) => {
                        desc_para = Some(p.range);
                        supplied.push((
                            di,
                            Field {
                                range: p.range,
                                name: "desc".to_string(),
                                value: Value::Markdown {
                                    range: p.range,
                                    children: p.children.clone(),
                                },
                            },
                        ));
                    }
                    None if !ps.schema.fields[di].optional => self.diag(
                        Diagnostic::new(Code::MissingField, sec.heading.range).argument("desc"),
                    ),
                    None => {}
                }
            }
            for (name, &i) in &data {
                if let Some(&di) = ps.by_name.get(name) {
                    supplied.push((
                        di,
                        Field {
                            range: sec.properties[i].range,
                            name: name.clone(),
                            value: sec.properties[i].value.clone(),
                        },
                    ));
                }
            }
            for &ri in &ps.required {
                let name = &ps.schema.fields[ri].name;
                if !data.contains_key(name) {
                    self.diag(
                        Diagnostic::new(Code::MissingField, sec.heading.range).argument(name),
                    );
                }
            }
            supplied.sort_by_key(|(di, _)| *di);
            for (di, f) in &supplied {
                for rule in &ps.schema.fields[*di].rules {
                    match (rule, &f.value) {
                        (Rule::Kebab, Value::Text { range, value })
                            if !grammar::kebab_case(value) =>
                        {
                            self.diag(Diagnostic::new(Code::NotKebabCase, *range));
                        }
                        (Rule::Alt, Value::Image(img)) if img.alt.is_none() => self.diag(
                            Diagnostic::new(Code::ImageAttributeRequired, img.range)
                                .argument("alt"),
                        ),
                        (Rule::Width, Value::Image(img)) if img.width.is_none() => self.diag(
                            Diagnostic::new(Code::ImageAttributeRequired, img.range)
                                .argument("width"),
                        ),
                        (Rule::Height, Value::Image(img)) if img.height.is_none() => self.diag(
                            Diagnostic::new(Code::ImageAttributeRequired, img.range)
                                .argument("height"),
                        ),
                        _ => {}
                    }
                }
            }
            let fields: Vec<Field> = supplied.into_iter().map(|(_, f)| f).collect();
            if role == Role::Row {
                for c in &sec.children {
                    match c {
                        Node::Section(s) => {
                            self.diag(Diagnostic::new(Code::TableRowContent, s.heading.range))
                        }
                        other => {
                            let r = other.range();
                            if Some(r) != desc_para {
                                self.diag(Diagnostic::new(Code::TableRowContent, r));
                            }
                        }
                    }
                }
            }
            sec.fields = Some(fields);
        }

        // Child sections.
        let subs = sec
            .children
            .iter()
            .filter(|c| matches!(c, Node::Section(_)))
            .count();
        if let Some((
            Layout {
                mode: LayoutMode::Grid { columns, rows },
                ..
            },
            prop_range,
        )) = &layout
        {
            let capacity = columns
                .parse::<u128>()
                .ok()
                .zip(rows.parse::<u128>().ok())
                .and_then(|(x, y)| x.checked_mul(y));
            if capacity.is_some_and(|cap| (subs as u128) > cap) {
                self.diag(Diagnostic::new(Code::GridOverflow, *prop_range));
            }
        }
        let (child_role, child_schema) = match (&schema, &table_schema) {
            (Some(s), _) => (Role::Item, Some(SchemaIndex::new(s.clone()))),
            (None, Some(t)) => (Role::Row, Some(SchemaIndex::new(t.clone()))),
            _ => (Role::Plain, None),
        };
        for c in &mut sec.children {
            if let Node::Section(s) = c {
                self.analyze_section(s, child_role, child_schema.as_ref());
            }
        }
        if let Some(cs) = &child_schema {
            self.check_unique(sec, cs);
        }

        // List modes (LST-1 to LST-3).
        if let Some((m, prop_range)) = mode {
            let mut owned = 0;
            for c in &mut sec.children {
                if let Node::Block(b) = c {
                    self.own_lists(b, m, &mut owned);
                }
            }
            if owned == 0 {
                self.diag(Diagnostic::new(Code::ListWithoutLists, prop_range));
            }
        }
    }

    fn check_unique(&mut self, sec: &Section, schema: &SchemaIndex) {
        // RUL-2: keys per declaration, in sibling order.
        let mut firsts: HashMap<(usize, String), Range> = HashMap::new();
        for c in &sec.children {
            let Node::Section(s) = c else { continue };
            for f in s.fields.iter().flatten() {
                let Some(&di) = schema.by_name.get(&f.name) else {
                    continue;
                };
                if !schema.schema.fields[di].rules.contains(&Rule::Unique) {
                    continue;
                }
                let key = match &f.value {
                    Value::Text { value, .. } => value.clone(),
                    Value::Number { value, .. } => number_key(value),
                    Value::Boolean { value, .. } => value.to_string(),
                    Value::Link(l) => l.destination.clone(),
                    Value::Image(i) => i.src.clone(),
                    _ => continue,
                };
                let r = f.value.range();
                match firsts.get(&(di, key.clone())) {
                    Some(&first) => {
                        self.diag(Diagnostic::new(Code::DuplicateValue, r).related(first))
                    }
                    None => {
                        firsts.insert((di, key), r);
                    }
                }
            }
        }
    }

    fn own_lists(&mut self, b: &mut Block, mode: ListMode, owned: &mut usize) {
        match b {
            Block::List(list) => {
                *owned += 1;
                list.mode = Some(mode);
                let mut first_checked: Option<Range> = None;
                for item in &mut list.items {
                    let ok = self.task_item(item);
                    if !ok {
                        self.diag(Diagnostic::new(Code::MissingTaskState, item.range));
                    } else if item.checked == Some(true) && mode == ListMode::Radio {
                        match first_checked {
                            Some(f) => self.diag(
                                Diagnostic::new(Code::MultipleRadioSelections, item.range)
                                    .related(f),
                            ),
                            None => first_checked = Some(item.range),
                        }
                    }
                    for child in &mut item.children {
                        self.own_lists(child, mode, owned);
                    }
                }
            }
            Block::BlockQuote { children, .. } => {
                for child in children {
                    self.own_lists(child, mode, owned);
                }
            }
            _ => {}
        }
    }

    /// LST-2: recognises the task marker of an owned list's item and parses
    /// the rest of its first paragraph without it.
    fn task_item(&mut self, item: &mut ListItem) -> bool {
        let Some(Block::Paragraph(p)) = item.children.first_mut() else {
            return false;
        };
        let Some(raw) = self.raws.get(&p.range.start) else {
            return false;
        };
        let content = &raw.content;
        let lead = content.len() - content.trim_start_matches([' ', '\t', '\n']).len();
        let Some((len, checked)) = grammar::task_marker(&content[lead..]) else {
            return false;
        };
        let rest_start = lead + len;
        let same_line = content[rest_start..].split('\n').next().unwrap_or("");
        if crate::chars::is_blank(same_line) {
            return false;
        }
        let rest = content[rest_start..].to_string();
        let map = raw.map[rest_start.min(raw.map.len())..].to_vec();
        p.children = self.inlines(&rest, &map);
        item.checked = Some(checked);
        true
    }

    // ---- schemas and values

    /// SCH-2 to SCH-4; returns the schema when it is valid.
    fn parse_schema(&mut self, v: &str, vr: Range) -> Option<Schema> {
        let Some(decls) = grammar::schema(v) else {
            self.diag(Diagnostic::new(Code::InvalidSchema, vr));
            return None;
        };
        let before = self.diags.len();
        let base = vr.start;
        let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
        let mut fields = Vec::new();
        for d in &decls {
            let range = Range::new(base + d.start, base + d.end);
            let (ty_name, ts, te) = &d.idents[0];
            let ty = FieldType::from_name(ty_name);
            if ty.is_none() {
                self.diag(Diagnostic::new(
                    Code::UnknownFieldType,
                    Range::new(base + ts, base + te),
                ));
            }
            let mut seen_rules: std::collections::HashSet<&str> = std::collections::HashSet::new();
            let mut rules = Vec::new();
            for (r, rs, re) in &d.idents[1..] {
                let rr = Range::new(base + rs, base + re);
                match Rule::from_name(r) {
                    None => self.diag(Diagnostic::new(Code::UnknownRule, rr)),
                    Some(_) if seen_rules.contains(r.as_str()) => {
                        self.diag(Diagnostic::new(Code::DuplicateRule, rr))
                    }
                    Some(rule) => {
                        if ty.is_some_and(|t| !rule.applies_to(t)) {
                            self.diag(Diagnostic::new(Code::RuleTypeMismatch, rr));
                        }
                        rules.push(rule);
                    }
                }
                seen_rules.insert(r);
            }
            if RESERVED_FIELDS.contains(&d.name.as_str()) {
                self.diag(Diagnostic::new(Code::InvalidFieldName, range));
            } else if seen.contains(d.name.as_str()) {
                self.diag(Diagnostic::new(Code::DuplicateField, range));
            } else if d.name == "title" && (d.optional || ty != Some(FieldType::Text)) {
                self.diag(Diagnostic::new(Code::InvalidTitleField, range));
            } else if d.name == "desc" && ty != Some(FieldType::Markdown) {
                self.diag(Diagnostic::new(Code::InvalidDescField, range));
            }
            seen.insert(&d.name);
            if let Some(field_type) = ty {
                fields.push(FieldDeclaration {
                    range,
                    name: d.name.clone(),
                    optional: d.optional,
                    field_type,
                    rules,
                });
            }
        }
        if !decls.iter().any(|d| d.name == "title") {
            self.diag(Diagnostic::new(Code::MissingTitleField, vr));
        }
        (self.diags.len() == before).then_some(Schema { range: vr, fields })
    }

    /// Section 8: types a data property's value.
    fn typed_value(&mut self, ty: FieldType, v: String, vr: Range) -> Value {
        let invalid = |v: String| Value::Invalid { range: vr, raw: v };
        match ty {
            FieldType::Text => Value::Text {
                range: vr,
                value: v,
            },
            FieldType::Markdown => {
                let children = self.value_inlines(&v, vr.start);
                if title_text(&children).is_empty() {
                    self.diag(Diagnostic::new(Code::InvalidMarkdownValue, vr));
                    return invalid(v);
                }
                Value::Markdown {
                    range: vr,
                    children,
                }
            }
            FieldType::Number => {
                if !grammar::number(&v) {
                    self.diag(Diagnostic::new(Code::InvalidNumberValue, vr));
                    return invalid(v);
                }
                Value::Number {
                    range: vr,
                    value: v,
                }
            }
            FieldType::Boolean => match v.as_str() {
                "true" | "false" => Value::Boolean {
                    range: vr,
                    value: v == "true",
                },
                _ => {
                    self.diag(Diagnostic::new(Code::InvalidBooleanValue, vr));
                    invalid(v)
                }
            },
            FieldType::Link => {
                let mut children = self.value_inlines(&v, vr.start);
                if children.len() == 1 {
                    if let Some(Inline::Link(l)) = children.pop() {
                        if !title_text(&l.children).is_empty() {
                            return Value::Link(l);
                        }
                    }
                }
                self.diag(Diagnostic::new(Code::InvalidLinkValue, vr));
                invalid(v)
            }
            FieldType::Image => {
                let children = self.value_inlines(&v, vr.start);
                if let Some(Inline::Image(img)) = children.first() {
                    if img.range.start == vr.start {
                        let dims = match &children[1..] {
                            [] => Some((None, None)),
                            [Inline::Text { range, value }] => {
                                let source = &self.text[range.start..range.end];
                                if value == source && !value.is_empty() {
                                    grammar::image_dimensions(value).map(|(w, h)| {
                                        (w.map(str::to_string), h.map(str::to_string))
                                    })
                                } else {
                                    None
                                }
                            }
                            _ => None,
                        };
                        if let Some((width, height)) = dims {
                            let mut img = img.clone();
                            img.range = vr;
                            img.width = width;
                            img.height = height;
                            return Value::Image(img);
                        }
                    }
                }
                self.diag(Diagnostic::new(Code::InvalidImageValue, vr));
                invalid(v)
            }
        }
    }

    // ---- headings (SEC-1, SEC-2)

    fn check_headings(&mut self, sec: &Section, parent_depth: Option<u8>) {
        if parent_depth.is_some_and(|p| sec.depth > p + 1) {
            self.diag(Diagnostic::new(
                Code::HeadingLevelSkipped,
                sec.heading.range,
            ));
        }
        if sec.title.is_empty() {
            self.diag(Diagnostic::new(Code::EmptyHeading, sec.heading.range));
        }
        for c in &sec.children {
            if let Node::Section(s) = c {
                self.check_headings(s, Some(sec.depth));
            }
        }
    }

    // ---- references (section 13), raw HTML (MD-1), pipe tables (MD-2)

    fn check_nodes(&mut self, nodes: &[Node]) {
        for n in nodes {
            match n {
                Node::Section(s) => {
                    self.check_inlines(&s.heading.children);
                    for p in &s.properties {
                        match &p.value {
                            Value::Link(l) => {
                                self.check_inlines(std::slice::from_ref(&Inline::Link(l.clone())))
                            }
                            Value::Image(i) => {
                                self.check_inlines(std::slice::from_ref(&Inline::Image(i.clone())))
                            }
                            Value::Markdown { children, .. } => self.check_inlines(children),
                            _ => {}
                        }
                    }
                    self.check_nodes(&s.children);
                }
                Node::Frontmatter(_) => {}
                Node::Block(b) => self.check_block(b),
            }
        }
    }

    fn check_block(&mut self, b: &Block) {
        match b {
            Block::Paragraph(p) => {
                self.check_inlines(&p.children);
                if let Some(raw) = self.raws.get(&p.range.start) {
                    let lines: Vec<&str> = raw.content.split('\n').collect();
                    let table = lines
                        .windows(2)
                        .any(|w| has_unescaped_pipe(w[0]) && grammar::delimiter_row(w[1]));
                    if table {
                        self.diag(Diagnostic::new(Code::PipeTable, p.range));
                    }
                }
            }
            Block::Heading(h) => self.check_inlines(&h.children),
            Block::HtmlBlock { range, .. } => self.diag(Diagnostic::new(Code::RawHtml, *range)),
            Block::Definition {
                range, destination, ..
            } => self.check_destination(destination, false, *range),
            Block::BlockQuote { children, .. } => {
                for c in children {
                    self.check_block(c);
                }
            }
            Block::List(l) => {
                for item in &l.items {
                    for c in &item.children {
                        self.check_block(c);
                    }
                }
            }
            Block::ThematicBreak { .. } | Block::CodeBlock { .. } => {}
        }
    }

    fn check_inlines(&mut self, nodes: &[Inline]) {
        for n in nodes {
            match n {
                Inline::HtmlInline { range, .. } => {
                    self.diag(Diagnostic::new(Code::RawHtml, *range))
                }
                Inline::Link(l) => {
                    let via_ref = self.meta.get(&l.range.start).is_some_and(|m| m.via_ref);
                    if !via_ref {
                        self.check_destination(&l.destination, false, l.range);
                    }
                    self.check_inlines(&l.children);
                }
                Inline::Image(img) => {
                    let (via_ref, description) = match self.meta.get(&img.range.start) {
                        Some(m) => (m.via_ref, m.description.clone()),
                        None => (false, Vec::new()),
                    };
                    if !via_ref {
                        self.check_destination(&img.src, true, img.range);
                    } else if grammar::scheme_prefix(&img.src)
                        .is_some_and(|s| !s.eq_ignore_ascii_case("https"))
                    {
                        self.diag(Diagnostic::new(Code::UnsupportedScheme, img.range));
                    }
                    self.check_inlines(&description);
                }
                Inline::Italic { children, .. }
                | Inline::Bold { children, .. }
                | Inline::Underline { children, .. } => self.check_inlines(children),
                Inline::Text { .. }
                | Inline::SoftBreak { .. }
                | Inline::HardBreak { .. }
                | Inline::Code { .. } => {}
            }
        }
    }

    fn check_destination(&mut self, dest: &str, image: bool, range: Range) {
        if let Some(scheme) = grammar::scheme_prefix(dest) {
            if scheme.eq_ignore_ascii_case("https") {
                if !grammar::https_uri(dest) {
                    self.diag(Diagnostic::new(Code::InvalidUrl, range));
                }
            } else if scheme.eq_ignore_ascii_case("mailto") && !image {
                if !grammar::mailto_uri(dest) {
                    self.diag(Diagnostic::new(Code::InvalidUrl, range));
                }
            } else {
                self.diag(Diagnostic::new(Code::UnsupportedScheme, range));
            }
            return;
        }
        if !grammar::relative_path(dest) {
            self.diag(Diagnostic::new(Code::InvalidRelativePath, range));
            return;
        }
        let body = dest.strip_suffix('/').unwrap_or(dest);
        let mut decoded = Vec::new();
        for seg in body.split('/') {
            match percent_decode(seg) {
                Some(d) if !d.contains(['/', '\\', '\0']) => decoded.push(d),
                _ => {
                    self.diag(Diagnostic::new(Code::InvalidRelativePath, range));
                    return;
                }
            }
        }
        match self.references {
            References::Unchecked => self.unchecked = true,
            References::Checked { directory, files } => {
                let mut path: Vec<&str> = directory.iter().map(String::as_str).collect();
                for seg in &decoded {
                    match seg.as_str() {
                        "." => {}
                        ".." => {
                            if path.pop().is_none() {
                                self.diag(Diagnostic::new(Code::ReferenceOutsideRoot, range));
                                return;
                            }
                        }
                        s => path.push(s),
                    }
                }
                if !files.exists(&path) {
                    self.diag(Diagnostic::new(Code::ReferenceNotFound, range));
                }
            }
        }
    }
}

/// A valid schema with its declarations indexed by name, shared by the
/// items or rows of one collection or table.
struct SchemaIndex {
    schema: Schema,
    by_name: HashMap<String, usize>,
    /// Required declarations other than `title` and `desc`, which are
    /// supplied by the heading and the body instead of properties.
    required: Vec<usize>,
}

impl SchemaIndex {
    fn new(schema: Schema) -> SchemaIndex {
        let mut by_name = HashMap::new();
        let mut required = Vec::new();
        for (i, f) in schema.fields.iter().enumerate() {
            by_name.insert(f.name.clone(), i);
            if !f.optional && f.name != "title" && f.name != "desc" {
                required.push(i);
            }
        }
        SchemaIndex {
            schema,
            by_name,
            required,
        }
    }

    fn get(&self, name: &str) -> Option<&FieldDeclaration> {
        self.by_name.get(name).map(|&i| &self.schema.fields[i])
    }
}

/// SCH-1 step 4: whether a value of `@items` is a valid type name in a role.
/// Only such a value names a schema property, and only such a value makes an
/// ignored `@items` ignore the property it names.
fn valid_type_name(v: &str, role: Role, parent_schema: Option<&SchemaIndex>) -> bool {
    let role_reserved = match role {
        Role::Document => v == "author",
        Role::Item => parent_schema.is_some_and(|s| s.by_name.contains_key(v)),
        Role::Row | Role::Plain => false,
    };
    grammar::property_name(v) && !RESERVED_TYPES.contains(&v) && !role_reserved
}

/// Moves a built section and its descendants into a [`Section`].
fn assemble(slots: &mut [Option<Built>], id: usize) -> Section {
    let Some(b) = slots[id].take() else {
        unreachable!("each section is assembled once");
    };
    let title = title_text(&b.heading.children);
    let children = b
        .children
        .into_iter()
        .map(|c| match c {
            Child::Section(s) => Node::Section(assemble(slots, s)),
            Child::Block(b) => Node::Block(b),
        })
        .collect();
    Section {
        range: b.heading.range,
        depth: b.depth,
        title,
        heading: b.heading,
        properties: b.properties,
        fields: None,
        children,
    }
}

/// A section's range runs from its heading to the greatest end among its
/// heading, properties and children (spec 15.2).
fn fix_range(sec: &mut Section) {
    let mut end = sec.heading.range.end;
    for p in &sec.properties {
        end = end.max(p.range.end);
    }
    for c in &mut sec.children {
        if let Node::Section(s) = c {
            fix_range(s);
        }
        end = end.max(c.range().end);
    }
    sec.range = Range::new(sec.heading.range.start, end);
}

/// The RUL-2 key of a number: its decimal value, so `1` equals `1.00` and
/// `-0` equals `0`.
fn number_key(v: &str) -> String {
    let (neg, digits) = match v.strip_prefix('-') {
        Some(d) => (true, d),
        None => (false, v),
    };
    let (int, frac) = digits.split_once('.').unwrap_or((digits, ""));
    let frac = frac.trim_end_matches('0');
    let zero = int.bytes().all(|c| c == b'0') && frac.is_empty();
    let mut key = String::new();
    if neg && !zero {
        key.push('-');
    }
    key.push_str(int);
    if !frac.is_empty() {
        key.push('.');
        key.push_str(frac);
    }
    key
}

/// Whether a line contains a `|` not immediately preceded by `\` (MD-2).
fn has_unescaped_pipe(line: &str) -> bool {
    let b = line.as_bytes();
    b.iter()
        .enumerate()
        .any(|(i, &c)| c == b'|' && (i == 0 || b[i - 1] != b'\\'))
}

/// Percent-decodes a path segment (REF-2); `None` if the bytes are not UTF-8.
fn percent_decode(seg: &str) -> Option<String> {
    let b = seg.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn number_keys() {
        assert_eq!(number_key("1"), number_key("1.00"));
        assert_eq!(number_key("-0"), number_key("0"));
        assert_eq!(number_key("-0.0"), "0");
        assert_ne!(number_key("-1"), number_key("1"));
        assert_eq!(number_key("12.50"), "12.5");
    }

    #[test]
    fn decodes_segments() {
        assert_eq!(
            percent_decode("site%20plan.png").as_deref(),
            Some("site plan.png")
        );
        assert_eq!(percent_decode("%ff"), None);
    }
}
