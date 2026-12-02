//! Block parsing: CommonMark 0.31.2 §3 to §5, with Typemark's frontmatter
//! detection (DOC-2) and property lines (spec 3.1).
//!
//! The algorithm is the line-by-line strategy of the CommonMark spec's
//! appendix "A parsing strategy", in the shape of the commonmark.js reference
//! implementation, extended to record source offsets: every block knows its
//! first non-whitespace offset and the last line on which it or a descendant
//! has a non-whitespace character (spec 15.2), and every byte of paragraph and
//! heading content knows where it came from.

use crate::chars::{is_blank, is_space_or_tab, unescape};
use crate::grammar;
use crate::inlines::{normalize_label, parse_reference, MapEntry};
use crate::source::{line_of, Line};

pub(crate) const NONE: usize = usize::MAX;
const CODE_INDENT: usize = 4;

/// The deepest a block can be nested. CommonMark sets no limit, but every
/// tree must stay shallow enough to walk, serialise and drop recursively on
/// a small stack (WASM). A container start that would nest deeper is not
/// recognised, so its line continues as text. Real documents never get near.
pub(crate) const MAX_BLOCK_DEPTH: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Document,
    List,
    BlockQuote,
    Item,
    Heading,
    ThematicBreak,
    CodeBlock,
    HtmlBlock,
    Paragraph,
    Definition,
}

impl Kind {
    fn accepts_lines(self) -> bool {
        matches!(self, Kind::Paragraph | Kind::CodeBlock | Kind::HtmlBlock)
    }

    fn can_contain(self, child: Kind) -> bool {
        match self {
            Kind::Document | Kind::BlockQuote | Kind::Item => child != Kind::Item,
            Kind::List => child == Kind::Item,
            _ => false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct ListData {
    pub ordered: bool,
    pub bullet: u8,
    pub start: u32,
    pub delimiter: u8,
    pub padding: usize,
    pub marker_offset: usize,
    pub tight: bool,
}

#[derive(Clone, Debug)]
pub(crate) struct Block {
    pub kind: Kind,
    pub parent: usize,
    pub first_child: usize,
    pub last_child: usize,
    pub prev: usize,
    pub next: usize,
    pub open: bool,
    /// 1-based line numbers as CommonMark's `sourcepos`, used for list tightness.
    pub start_line: usize,
    pub end_line: usize,
    /// Offset of the block's first non-whitespace character.
    pub start_off: usize,
    /// Index of the last line on which the block or a descendant has a
    /// non-whitespace character.
    pub last_line: usize,
    pub content: String,
    pub map: Vec<MapEntry>,
    pub level: u8,
    pub list: ListData,
    pub fenced: bool,
    pub fence_char: u8,
    pub fence_len: usize,
    pub fence_offset: usize,
    pub info: Option<String>,
    pub literal: String,
    pub html_type: u8,
    /// Definitions: label as written (without brackets), destination, title, end offset.
    pub label: String,
    pub destination: String,
    pub title: Option<String>,
    pub end_off: usize,
    /// Nesting depth: 0 for the document.
    pub depth: usize,
}

impl Block {
    fn new(kind: Kind) -> Block {
        Block {
            kind,
            parent: NONE,
            first_child: NONE,
            last_child: NONE,
            prev: NONE,
            next: NONE,
            open: true,
            start_line: 0,
            end_line: 0,
            start_off: 0,
            last_line: 0,
            content: String::new(),
            map: Vec::new(),
            level: 0,
            list: ListData::default(),
            fenced: false,
            fence_char: 0,
            fence_len: 0,
            fence_offset: 0,
            info: None,
            literal: String::new(),
            html_type: 0,
            label: String::new(),
            destination: String::new(),
            title: None,
            end_off: 0,
            depth: 0,
        }
    }
}

/// A link reference definition found while parsing.
pub(crate) struct RefDef {
    pub key: String,
    pub start: usize,
    pub destination: String,
    pub title: Option<String>,
}

/// The block tree and everything the Typemark layer needs from line processing.
pub(crate) struct BlockTree {
    pub blocks: Vec<Block>,
    pub refs: Vec<RefDef>,
    /// Lines that belong to a code block or an HTML block (PROP-1 exemption).
    pub literal_lines: Vec<bool>,
    /// Property lines as (heading block, line index), in order.
    pub prop_lines: Vec<(usize, usize)>,
    /// Lines after a property block that are neither blank nor a heading (PROP-2).
    pub blank_required: Vec<usize>,
    /// Index of the frontmatter's closing line (DOC-2).
    pub frontmatter_end: Option<usize>,
}

pub(crate) const DOC: usize = 0;

struct Parser<'a> {
    text: &'a str,
    lines: &'a [Line],
    blocks: Vec<Block>,
    refs: Vec<RefDef>,
    tip: usize,
    oldtip: usize,
    current: &'a str,
    line_number: usize,
    offset: usize,
    column: usize,
    next_nonspace: usize,
    next_nonspace_column: usize,
    indent: usize,
    indented: bool,
    blank: bool,
    partially_consumed_tab: bool,
    all_closed: bool,
    last_matched_container: usize,
    literal_lines: Vec<bool>,
    prop_lines: Vec<(usize, usize)>,
    blank_required: Vec<usize>,
    prop_heading: usize,
    prop_after: bool,
    new_top_heading: usize,
}

/// Parses the block structure of the source text. In Typemark mode, the
/// first lines may be frontmatter and property lines are taken out of the
/// line stream (spec 3.1); otherwise the input is plain CommonMark.
pub(crate) fn parse_blocks(text: &str, lines: &[Line], typemark: bool) -> BlockTree {
    let mut doc = Block::new(Kind::Document);
    doc.start_line = 1;
    let mut p = Parser {
        text,
        lines,
        blocks: vec![doc],
        refs: Vec::new(),
        tip: DOC,
        oldtip: DOC,
        current: "",
        line_number: 0,
        offset: 0,
        column: 0,
        next_nonspace: 0,
        next_nonspace_column: 0,
        indent: 0,
        indented: false,
        blank: false,
        partially_consumed_tab: false,
        all_closed: true,
        last_matched_container: DOC,
        literal_lines: vec![false; lines.len()],
        prop_lines: Vec::new(),
        blank_required: Vec::new(),
        prop_heading: NONE,
        prop_after: false,
        new_top_heading: NONE,
    };
    let mut first = 0;
    let mut frontmatter_end = None;
    if typemark {
        if let Some(open) = lines
            .first()
            .and_then(|l| grammar::frontmatter_fence(p.line_text(l)))
        {
            for (j, line) in lines.iter().enumerate().skip(1) {
                if grammar::frontmatter_fence(p.line_text(line)) == Some(open) {
                    frontmatter_end = Some(j);
                    first = j + 1;
                    break;
                }
            }
        }
    }
    p.line_number = first;
    for i in first..lines.len() {
        if typemark {
            p.incorporate_line_typemark(i);
        } else {
            p.incorporate_line(i);
        }
    }
    while p.tip != NONE {
        p.finalize(p.tip, lines.len());
    }
    BlockTree {
        blocks: p.blocks,
        refs: p.refs,
        literal_lines: p.literal_lines,
        prop_lines: p.prop_lines,
        blank_required: p.blank_required,
        frontmatter_end,
    }
}

fn peek(s: &str, i: usize) -> Option<u8> {
    s.as_bytes().get(i).copied()
}

impl<'a> Parser<'a> {
    fn line_text(&self, l: &Line) -> &'a str {
        &self.text[l.start..l.end]
    }

    fn rest(&self) -> &'a str {
        self.current.get(self.next_nonspace..).unwrap_or("")
    }

    // ---- tree

    fn append_child(&mut self, parent: usize, child: usize) {
        let last = self.blocks[parent].last_child;
        self.blocks[child].parent = parent;
        self.blocks[child].prev = last;
        if last == NONE {
            self.blocks[parent].first_child = child;
        } else {
            self.blocks[last].next = child;
        }
        self.blocks[parent].last_child = child;
    }

    fn insert_before(&mut self, node: usize, new: usize) {
        let prev = self.blocks[node].prev;
        let parent = self.blocks[node].parent;
        self.blocks[new].parent = parent;
        self.blocks[new].prev = prev;
        self.blocks[new].next = node;
        self.blocks[node].prev = new;
        if prev == NONE {
            if parent != NONE {
                self.blocks[parent].first_child = new;
            }
        } else {
            self.blocks[prev].next = new;
        }
    }

    fn unlink(&mut self, node: usize) {
        let Block {
            parent, prev, next, ..
        } = self.blocks[node];
        if prev != NONE {
            self.blocks[prev].next = next;
        } else if parent != NONE {
            self.blocks[parent].first_child = next;
        }
        if next != NONE {
            self.blocks[next].prev = prev;
        } else if parent != NONE {
            self.blocks[parent].last_child = prev;
        }
        self.blocks[node].parent = NONE;
        self.blocks[node].prev = NONE;
        self.blocks[node].next = NONE;
    }

    /// Records that `b` has a non-whitespace character on the current line.
    fn mark(&mut self, mut b: usize) {
        let idx = self.line_number - 1;
        while b != NONE && self.blocks[b].kind != Kind::Document {
            self.blocks[b].last_line = idx;
            b = self.blocks[b].parent;
        }
    }

    fn line_start(&self) -> usize {
        self.lines[self.line_number - 1].start
    }

    // ---- line processing

    fn incorporate_line_typemark(&mut self, idx: usize) {
        let line = self.line_text(&self.lines[idx]);
        if self.prop_heading != NONE {
            if line.starts_with('@') {
                self.prop_lines.push((self.prop_heading, idx));
                self.prop_after = true;
                self.line_number += 1;
                return;
            }
            if self.prop_after && !is_blank(line) && !grammar::atx_heading_line(line) {
                self.blank_required.push(idx);
            }
            self.prop_heading = NONE;
            self.prop_after = false;
        }
        self.new_top_heading = NONE;
        self.incorporate_line(idx);
        if self.new_top_heading != NONE {
            self.prop_heading = self.new_top_heading;
            self.prop_after = false;
        }
    }

    fn find_next_nonspace(&mut self) {
        let b = self.current.as_bytes();
        let mut i = self.offset;
        let mut cols = self.column;
        while let Some(&c) = b.get(i) {
            if c == b' ' {
                i += 1;
                cols += 1;
            } else if c == b'\t' {
                i += 1;
                cols += 4 - (cols % 4);
            } else {
                break;
            }
        }
        self.blank = i >= b.len();
        self.next_nonspace = i;
        self.next_nonspace_column = cols;
        self.indent = cols - self.column;
        self.indented = self.indent >= CODE_INDENT;
    }

    fn advance_next_nonspace(&mut self) {
        self.offset = self.next_nonspace;
        self.column = self.next_nonspace_column;
        self.partially_consumed_tab = false;
    }

    fn advance_offset(&mut self, mut count: usize, columns: bool) {
        let b = self.current.as_bytes();
        while count > 0 && self.offset < b.len() {
            if b[self.offset] == b'\t' {
                let to_tab = 4 - (self.column % 4);
                if columns {
                    self.partially_consumed_tab = to_tab > count;
                    let adv = to_tab.min(count);
                    self.column += adv;
                    if !self.partially_consumed_tab {
                        self.offset += 1;
                    }
                    count -= adv;
                } else {
                    self.partially_consumed_tab = false;
                    self.column += to_tab;
                    self.offset += 1;
                    count -= 1;
                }
            } else {
                self.partially_consumed_tab = false;
                self.offset += 1;
                self.column += 1;
                count -= 1;
            }
        }
    }

    fn advance_to_end(&mut self) {
        let n = self.current.len().saturating_sub(self.offset);
        self.advance_offset(n, false);
    }

    fn add_line(&mut self) {
        let tip = self.tip;
        let ls = self.line_start();
        let ending = self.lines[self.line_number - 1].ending;
        if self.partially_consumed_tab {
            let to_tab = 4 - (self.column % 4);
            for _ in 0..to_tab {
                self.blocks[tip].map.push(MapEntry {
                    s: ls + self.offset,
                    w: 0,
                    nl: false,
                });
                self.blocks[tip].content.push(' ');
            }
            self.offset += 1;
        }
        let slice = self.current.get(self.offset..).unwrap_or("");
        let base = ls + self.offset;
        let line_number = self.line_number;
        let block = &mut self.blocks[tip];
        // A paragraph left empty by definitions extracted at a failed setext
        // underline starts again with the first character of this line.
        if block.kind == Kind::Paragraph
            && block
                .content
                .bytes()
                .all(|c| matches!(c, b' ' | b'\t' | b'\n'))
        {
            let lead = slice.bytes().take_while(|&c| is_space_or_tab(c)).count();
            block.start_off = base + lead;
            block.start_line = line_number;
        }
        block.map.extend((0..slice.len()).map(|j| MapEntry {
            s: base + j,
            w: 1,
            nl: false,
        }));
        block.map.push(MapEntry {
            s: ls + self.current.len(),
            w: ending,
            nl: true,
        });
        block.content.push_str(slice);
        block.content.push('\n');
        let kind = block.kind;
        if !is_blank(slice) {
            self.mark(tip);
        }
        if matches!(kind, Kind::CodeBlock | Kind::HtmlBlock) {
            self.literal_lines[self.line_number - 1] = true;
        }
    }

    fn add_child(&mut self, kind: Kind, offset: usize) -> usize {
        while !self.blocks[self.tip].kind.can_contain(kind) {
            self.finalize(self.tip, self.line_number - 1);
        }
        let mut b = Block::new(kind);
        b.start_line = self.line_number;
        let bytes = self.current.as_bytes();
        let mut p0 = offset;
        while p0 < bytes.len() && is_space_or_tab(bytes[p0]) {
            p0 += 1;
        }
        b.start_off = self.line_start() + p0;
        b.last_line = self.line_number - 1;
        b.depth = self.blocks[self.tip].depth + 1;
        self.blocks.push(b);
        let id = self.blocks.len() - 1;
        self.append_child(self.tip, id);
        self.mark(id);
        self.tip = id;
        id
    }

    fn close_unmatched_blocks(&mut self) {
        if !self.all_closed {
            while self.oldtip != self.last_matched_container && self.oldtip != NONE {
                let parent = self.blocks[self.oldtip].parent;
                self.finalize(self.oldtip, self.line_number - 1);
                self.oldtip = parent;
            }
            self.all_closed = true;
        }
    }

    fn finalize(&mut self, block: usize, line_number: usize) {
        let above = self.blocks[block].parent;
        self.blocks[block].open = false;
        self.blocks[block].end_line = line_number;
        match self.blocks[block].kind {
            Kind::Document => self.remove_link_reference_definitions(),
            Kind::List => {
                let mut tight = true;
                let mut item = self.blocks[block].first_child;
                'items: while item != NONE {
                    if self.blocks[item].next != NONE && self.ends_with_blank_line(item) {
                        tight = false;
                        break;
                    }
                    let mut sub = self.blocks[item].first_child;
                    while sub != NONE {
                        if self.blocks[sub].next != NONE && self.ends_with_blank_line(sub) {
                            tight = false;
                            break 'items;
                        }
                        sub = self.blocks[sub].next;
                    }
                    item = self.blocks[item].next;
                }
                self.blocks[block].list.tight = tight;
                let last = self.blocks[block].last_child;
                if last != NONE {
                    self.blocks[block].end_line = self.blocks[last].end_line;
                }
            }
            Kind::Item => {
                let last = self.blocks[block].last_child;
                self.blocks[block].end_line = if last != NONE {
                    self.blocks[last].end_line
                } else {
                    self.blocks[block].start_line
                };
            }
            Kind::CodeBlock => {
                let b = &mut self.blocks[block];
                let content = std::mem::take(&mut b.content);
                if b.fenced {
                    let (first, rest) = content.split_once('\n').unwrap_or((&content, ""));
                    let info = unescape(first.trim_matches([' ', '\t']));
                    b.info = (!info.is_empty()).then_some(info);
                    b.literal = rest.to_string();
                } else {
                    let mut lines: Vec<&str> = content.split('\n').collect();
                    while lines.len() > 1 && lines.last().is_some_and(|l| is_blank(l)) {
                        lines.pop();
                    }
                    b.literal = lines.join("\n") + "\n";
                    b.end_line = b.start_line + lines.len() - 1;
                }
                b.map = Vec::new();
            }
            Kind::HtmlBlock => {
                let b = &mut self.blocks[block];
                let content = std::mem::take(&mut b.content);
                b.literal = content.strip_suffix('\n').unwrap_or(&content).to_string();
                b.map = Vec::new();
            }
            _ => {}
        }
        self.tip = above;
    }

    fn ends_with_blank_line(&self, b: usize) -> bool {
        let next = self.blocks[b].next;
        next != NONE && self.blocks[b].end_line + 1 != self.blocks[next].start_line
    }

    /// Removes link reference definitions from the start of every paragraph
    /// (CommonMark 0.31.2 parses them when the document is finalized), and
    /// drops paragraphs that are left blank.
    fn remove_link_reference_definitions(&mut self) {
        let mut stack = vec![DOC];
        let mut paragraphs = Vec::new();
        while let Some(b) = stack.pop() {
            if self.blocks[b].kind == Kind::Paragraph {
                paragraphs.push(b);
            }
            let mut children = Vec::new();
            let mut c = self.blocks[b].first_child;
            while c != NONE {
                children.push(c);
                c = self.blocks[c].next;
            }
            stack.extend(children.into_iter().rev());
        }
        for p in paragraphs {
            self.extract_definitions(p);
            if self.blocks[p]
                .content
                .bytes()
                .all(|c| matches!(c, b' ' | b'\t' | b'\n'))
            {
                self.unlink(p);
            }
        }
    }

    /// Removes the link reference definitions at the start of a paragraph's
    /// content, inserting a definition block before the paragraph for each.
    fn extract_definitions(&mut self, node: usize) {
        let mut offset = 0;
        let mut found = false;
        loop {
            let b = &self.blocks[node];
            let rest = &b.content[offset..];
            if !rest.starts_with('[') {
                break;
            }
            let Some(r) = parse_reference(rest) else {
                break;
            };
            let bytes = b.content.as_bytes();
            let end = offset + r.consumed;
            let mut k = end.saturating_sub(1).min(b.map.len().saturating_sub(1));
            while k > offset && (b.map[k].nl || is_space_or_tab(bytes[k])) {
                k -= 1;
            }
            let start = b.map.get(offset).map_or(0, |m| m.s);
            let line = line_of(self.lines, b.map.get(k).map_or(start, |m| m.s));
            let mut def = Block::new(Kind::Definition);
            def.open = false;
            def.start_off = start;
            def.end_off = self.lines.get(line).map_or(start, |l| l.end);
            def.start_line = line_of(self.lines, start) + 1;
            def.end_line = line + 1;
            def.last_line = line;
            def.depth = b.depth;
            def.label = r.raw_label[1..r.raw_label.len() - 1].to_string();
            def.destination = r.destination.clone();
            def.title = r.title.clone().filter(|t| !t.is_empty());
            self.refs.push(RefDef {
                key: normalize_label(&r.raw_label),
                start,
                destination: r.destination,
                title: r.title,
            });
            self.blocks.push(def);
            let id = self.blocks.len() - 1;
            self.insert_before(node, id);
            offset = end;
            found = true;
        }
        if !found {
            return;
        }
        let lines = self.lines;
        let b = &mut self.blocks[node];
        b.content = b.content[offset..].to_string();
        b.map = b.map.split_off(offset.min(b.map.len()));
        let q = b
            .content
            .bytes()
            .position(|c| !matches!(c, b' ' | b'\t' | b'\n'))
            .unwrap_or(b.content.len());
        if let Some(m) = b.map.get(q) {
            let s = m.s;
            b.start_off = s;
            b.start_line = line_of(lines, s) + 1;
        }
    }

    fn incorporate_line(&mut self, idx: usize) {
        let mut all_matched = true;
        let mut container = DOC;
        self.oldtip = self.tip;
        self.offset = 0;
        self.column = 0;
        self.blank = false;
        self.partially_consumed_tab = false;
        self.line_number += 1;
        let line = self.lines[idx];
        self.current = &self.text[line.start..line.end];

        loop {
            let last = self.blocks[container].last_child;
            if last == NONE || !self.blocks[last].open {
                break;
            }
            container = last;
            self.find_next_nonspace();
            match self.continue_block(container) {
                0 => {}
                1 => all_matched = false,
                _ => return,
            }
            if !all_matched {
                container = self.blocks[container].parent;
                break;
            }
        }

        self.all_closed = container == self.oldtip;
        self.last_matched_container = container;

        let mut matched_leaf = self.blocks[container].kind != Kind::Paragraph
            && self.blocks[container].kind.accepts_lines();
        while !matched_leaf {
            self.find_next_nonspace();
            if !self.indented
                && !self
                    .rest()
                    .bytes()
                    .next()
                    .is_some_and(|c| b"#`~*+_=<>-".contains(&c) || c.is_ascii_digit())
            {
                self.advance_next_nonspace();
                break;
            }
            let mut res = 0;
            for start in 0..8 {
                res = self.try_start(start, container);
                if res != 0 {
                    break;
                }
            }
            match res {
                1 => container = self.tip,
                2 => {
                    container = self.tip;
                    matched_leaf = true;
                }
                _ => {
                    self.advance_next_nonspace();
                    break;
                }
            }
        }

        if !self.all_closed && !self.blank && self.blocks[self.tip].kind == Kind::Paragraph {
            self.add_line();
        } else {
            self.close_unmatched_blocks();
            let kind = self.blocks[container].kind;
            if kind.accepts_lines() {
                self.add_line();
                if kind == Kind::HtmlBlock {
                    let t = self.blocks[container].html_type;
                    let rest = self.current.get(self.offset..).unwrap_or("");
                    if (1..=5).contains(&t) && html_block_closes(t, rest) {
                        self.finalize(container, self.line_number);
                    }
                }
            } else if self.offset < self.current.len() && !self.blank {
                self.add_child(Kind::Paragraph, self.offset);
                self.advance_next_nonspace();
                self.add_line();
            }
        }
    }

    fn continue_block(&mut self, container: usize) -> u8 {
        match self.blocks[container].kind {
            Kind::Document | Kind::List => 0,
            Kind::BlockQuote => {
                if !self.indented && peek(self.current, self.next_nonspace) == Some(b'>') {
                    self.advance_next_nonspace();
                    self.advance_offset(1, false);
                    if peek(self.current, self.offset).is_some_and(is_space_or_tab) {
                        self.advance_offset(1, true);
                    }
                    self.mark(container);
                    0
                } else {
                    1
                }
            }
            Kind::Item => {
                let data = self.blocks[container].list;
                if self.blank {
                    if self.blocks[container].first_child == NONE {
                        return 1;
                    }
                    self.advance_next_nonspace();
                } else if self.indent >= data.marker_offset + data.padding {
                    self.advance_offset(data.marker_offset + data.padding, true);
                } else {
                    return 1;
                }
                0
            }
            Kind::Heading | Kind::ThematicBreak | Kind::Definition => 1,
            Kind::CodeBlock => {
                let b = &self.blocks[container];
                if b.fenced {
                    let (fc, fl, fo) = (b.fence_char, b.fence_len, b.fence_offset);
                    let rest = self.rest();
                    let run = rest.bytes().take_while(|&c| c == fc).count();
                    let closes =
                        self.indent <= 3 && run >= 3 && run >= fl && is_blank(&rest[run..]);
                    if closes {
                        self.mark(container);
                        self.literal_lines[self.line_number - 1] = true;
                        self.finalize(container, self.line_number);
                        return 2;
                    }
                    let mut i = fo;
                    while i > 0 && peek(self.current, self.offset).is_some_and(is_space_or_tab) {
                        self.advance_offset(1, true);
                        i -= 1;
                    }
                } else if self.indent >= CODE_INDENT {
                    self.advance_offset(CODE_INDENT, true);
                } else if self.blank {
                    self.advance_next_nonspace();
                } else {
                    return 1;
                }
                0
            }
            Kind::HtmlBlock => {
                let t = self.blocks[container].html_type;
                if self.blank && (t == 6 || t == 7) {
                    1
                } else {
                    0
                }
            }
            Kind::Paragraph => {
                if self.blank {
                    1
                } else {
                    0
                }
            }
        }
    }

    fn try_start(&mut self, which: usize, container: usize) -> u8 {
        match which {
            0 => self.start_block_quote(container),
            1 => self.start_atx_heading(),
            2 => self.start_fenced_code(),
            3 => self.start_html_block(container),
            4 => self.start_setext_heading(container),
            5 => self.start_thematic_break(),
            6 => self.start_list_item(container),
            _ => self.start_indented_code(),
        }
    }

    /// The depth a new block of `kind` started on this line would get. After
    /// the unmatched blocks close, `container` is the tip, and `add_child`
    /// closes blocks up from it until one can contain the new block, so a
    /// paragraph, for example, never becomes its parent.
    fn depth_of_new(&self, container: usize, kind: Kind) -> usize {
        let mut parent = container;
        while parent != NONE && !self.blocks[parent].kind.can_contain(kind) {
            parent = self.blocks[parent].parent;
        }
        if parent == NONE {
            1
        } else {
            self.blocks[parent].depth + 1
        }
    }

    fn start_block_quote(&mut self, container: usize) -> u8 {
        if self.indented
            || peek(self.current, self.next_nonspace) != Some(b'>')
            || self.depth_of_new(container, Kind::BlockQuote) > MAX_BLOCK_DEPTH
        {
            return 0;
        }
        self.advance_next_nonspace();
        self.advance_offset(1, false);
        if peek(self.current, self.offset).is_some_and(is_space_or_tab) {
            self.advance_offset(1, true);
        }
        self.close_unmatched_blocks();
        self.add_child(Kind::BlockQuote, self.next_nonspace);
        1
    }

    fn start_atx_heading(&mut self) -> u8 {
        if self.indented {
            return 0;
        }
        let rest = self.rest().as_bytes();
        let hashes = rest.iter().take_while(|&&c| c == b'#').count();
        if !(1..=6).contains(&hashes) {
            return 0;
        }
        let mut len = hashes;
        match rest.get(hashes) {
            None => {}
            Some(&c) if is_space_or_tab(c) => {
                while rest.get(len).is_some_and(|&c| is_space_or_tab(c)) {
                    len += 1;
                }
            }
            Some(_) => return 0,
        }
        let marker = self.next_nonspace;
        self.advance_next_nonspace();
        self.advance_offset(len, false);
        self.close_unmatched_blocks();
        let id = self.add_child(Kind::Heading, marker);
        self.blocks[id].level = hashes as u8;
        let raw = self.current.get(self.offset..).unwrap_or("");
        let content = strip_closing_sequence(raw);
        let base = self.line_start() + self.offset;
        let b = &mut self.blocks[id];
        b.content = content.to_string();
        b.map = (0..content.len())
            .map(|j| MapEntry {
                s: base + j,
                w: 1,
                nl: false,
            })
            .collect();
        if b.parent == DOC {
            self.new_top_heading = id;
        }
        self.advance_to_end();
        2
    }

    fn start_fenced_code(&mut self) -> u8 {
        if self.indented {
            return 0;
        }
        let rest = self.rest();
        let Some(&c) = rest.as_bytes().first() else {
            return 0;
        };
        if c != b'`' && c != b'~' {
            return 0;
        }
        let run = rest.bytes().take_while(|&x| x == c).count();
        if run < 3 || (c == b'`' && rest[run..].contains('`')) {
            return 0;
        }
        self.close_unmatched_blocks();
        let id = self.add_child(Kind::CodeBlock, self.next_nonspace);
        let b = &mut self.blocks[id];
        b.fenced = true;
        b.fence_len = run;
        b.fence_char = c;
        b.fence_offset = self.indent;
        self.advance_next_nonspace();
        self.advance_offset(run, false);
        2
    }

    fn start_html_block(&mut self, container: usize) -> u8 {
        if self.indented || peek(self.current, self.next_nonspace) != Some(b'<') {
            return 0;
        }
        let s = self.rest();
        for t in 1..=7u8 {
            let lazy_paragraph =
                !self.all_closed && !self.blank && self.blocks[self.tip].kind == Kind::Paragraph;
            if html_block_starts(t, s)
                && (t < 7 || (self.blocks[container].kind != Kind::Paragraph && !lazy_paragraph))
            {
                self.close_unmatched_blocks();
                let id = self.add_child(Kind::HtmlBlock, self.offset);
                self.blocks[id].html_type = t;
                return 2;
            }
        }
        0
    }

    fn start_setext_heading(&mut self, container: usize) -> u8 {
        if self.indented || self.blocks[container].kind != Kind::Paragraph {
            return 0;
        }
        let rest = self.rest();
        let Some(&c) = rest.as_bytes().first() else {
            return 0;
        };
        if c != b'=' && c != b'-' {
            return 0;
        }
        let run = rest.bytes().take_while(|&x| x == c).count();
        if !is_blank(&rest[run..]) {
            return 0;
        }
        self.close_unmatched_blocks();
        self.extract_definitions(container);
        if self.blocks[container].content.is_empty() {
            return 0;
        }
        let b = &mut self.blocks[container];
        b.kind = Kind::Heading;
        b.level = if c == b'=' { 1 } else { 2 };
        // The content keeps its final LF; inline parsing trims it.
        self.mark(container);
        if self.blocks[container].parent == DOC {
            self.new_top_heading = container;
        }
        self.tip = container;
        self.advance_to_end();
        2
    }

    fn start_thematic_break(&mut self) -> u8 {
        if self.indented || !grammar::thematic_break(self.rest()) {
            return 0;
        }
        self.close_unmatched_blocks();
        self.add_child(Kind::ThematicBreak, self.next_nonspace);
        self.advance_to_end();
        2
    }

    fn start_list_item(&mut self, container: usize) -> u8 {
        if self.indented && self.blocks[container].kind != Kind::List {
            return 0;
        }
        let saved = (self.offset, self.column, self.partially_consumed_tab);
        let Some(data) = self.parse_list_marker(container) else {
            return 0;
        };
        // The item joins `container` when it is a matching list; otherwise a
        // new list opens where CommonMark would put it (MD-10).
        let item_depth = if self.blocks[container].kind == Kind::List
            && lists_match(&self.blocks[container].list, &data)
        {
            self.blocks[container].depth + 1
        } else {
            self.depth_of_new(container, Kind::List) + 1
        };
        if item_depth > MAX_BLOCK_DEPTH {
            // Not recognised: later block starts are tried at the same position.
            (self.offset, self.column, self.partially_consumed_tab) = saved;
            return 0;
        }
        self.close_unmatched_blocks();
        let tip = self.tip;
        if self.blocks[tip].kind != Kind::List || !lists_match(&self.blocks[tip].list, &data) {
            let id = self.add_child(Kind::List, self.next_nonspace);
            self.blocks[id].list = data;
        }
        let id = self.add_child(Kind::Item, self.next_nonspace);
        self.blocks[id].list = data;
        1
    }

    fn parse_list_marker(&mut self, container: usize) -> Option<ListData> {
        if self.indent >= 4 {
            return None;
        }
        let rest = self.rest().as_bytes();
        let mut data = ListData {
            tight: true,
            marker_offset: self.indent,
            ..ListData::default()
        };
        let marker_len;
        match rest.first() {
            Some(&c @ (b'*' | b'+' | b'-')) => {
                data.bullet = c;
                marker_len = 1;
            }
            Some(c) if c.is_ascii_digit() => {
                let digits = rest.iter().take_while(|c| c.is_ascii_digit()).count();
                if digits > 9 {
                    return None;
                }
                let delim = *rest.get(digits)?;
                if delim != b'.' && delim != b')' {
                    return None;
                }
                let start: u32 = std::str::from_utf8(&rest[..digits]).ok()?.parse().ok()?;
                if self.blocks[container].kind == Kind::Paragraph && start != 1 {
                    return None;
                }
                data.ordered = true;
                data.start = start;
                data.delimiter = delim;
                marker_len = digits + 1;
            }
            _ => return None,
        }
        match rest.get(marker_len) {
            None => {}
            Some(&c) if is_space_or_tab(c) => {}
            Some(_) => return None,
        }
        if self.blocks[container].kind == Kind::Paragraph
            && is_blank(std::str::from_utf8(&rest[marker_len..]).unwrap_or(""))
        {
            return None;
        }
        self.advance_next_nonspace();
        self.advance_offset(marker_len, true);
        let spaces_start_col = self.column;
        let spaces_start_offset = self.offset;
        loop {
            self.advance_offset(1, true);
            let next = peek(self.current, self.offset);
            if !(self.column - spaces_start_col < 5 && next.is_some_and(is_space_or_tab)) {
                break;
            }
        }
        let blank_item = peek(self.current, self.offset).is_none();
        let spaces_after = self.column - spaces_start_col;
        if !(1..5).contains(&spaces_after) || blank_item {
            data.padding = marker_len + 1;
            self.column = spaces_start_col;
            self.offset = spaces_start_offset;
            if peek(self.current, self.offset).is_some_and(is_space_or_tab) {
                self.advance_offset(1, true);
            }
        } else {
            data.padding = marker_len + spaces_after;
        }
        Some(data)
    }

    fn start_indented_code(&mut self) -> u8 {
        if !self.indented || self.blocks[self.tip].kind == Kind::Paragraph || self.blank {
            return 0;
        }
        self.advance_offset(CODE_INDENT, true);
        self.close_unmatched_blocks();
        self.add_child(Kind::CodeBlock, self.offset);
        2
    }
}

fn lists_match(a: &ListData, b: &ListData) -> bool {
    a.ordered == b.ordered && a.delimiter == b.delimiter && a.bullet == b.bullet
}

/// Removes an ATX heading's closing sequence (§4.2) from the text after the
/// opening sequence.
fn strip_closing_sequence(raw: &str) -> &str {
    let t = raw.trim_end_matches([' ', '\t']);
    let h = t.trim_end_matches('#');
    if h.len() == t.len() {
        return raw;
    }
    if is_blank(h) {
        return "";
    }
    if h.ends_with([' ', '\t']) {
        return h.trim_end_matches([' ', '\t']);
    }
    raw
}

const BLOCK_TAGS: &[&str] = &[
    "address",
    "article",
    "aside",
    "base",
    "basefont",
    "blockquote",
    "body",
    "caption",
    "center",
    "col",
    "colgroup",
    "dd",
    "details",
    "dialog",
    "dir",
    "div",
    "dl",
    "dt",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "frame",
    "frameset",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "head",
    "header",
    "hr",
    "html",
    "iframe",
    "legend",
    "li",
    "link",
    "main",
    "menu",
    "menuitem",
    "nav",
    "noframes",
    "ol",
    "optgroup",
    "option",
    "p",
    "param",
    "search",
    "section",
    "summary",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "title",
    "tr",
    "track",
    "ul",
];

/// Whether `s` (the line from the first non-space) starts an HTML block of
/// type `t` (§4.6).
fn html_block_starts(t: u8, s: &str) -> bool {
    let b = s.as_bytes();
    let lower = |i: usize| b.get(i).map(u8::to_ascii_lowercase);
    match t {
        1 => {
            for tag in ["script", "pre", "textarea", "style"] {
                let end = 1 + tag.len();
                if b.len() >= end
                    && b[1..end].eq_ignore_ascii_case(tag.as_bytes())
                    && matches!(b.get(end), None | Some(b' ' | b'\t' | b'>'))
                {
                    return true;
                }
            }
            false
        }
        2 => s.starts_with("<!--"),
        3 => s.starts_with("<?"),
        4 => s.starts_with("<!") && b.get(2).is_some_and(u8::is_ascii_alphabetic),
        5 => s.starts_with("<![CDATA["),
        6 => {
            let start = if b.get(1) == Some(&b'/') { 2 } else { 1 };
            let len = b[start.min(b.len())..]
                .iter()
                .take_while(|c| c.is_ascii_alphanumeric())
                .count();
            if len == 0 {
                return false;
            }
            let name: String = (start..start + len)
                .filter_map(lower)
                .map(char::from)
                .collect();
            if !BLOCK_TAGS.contains(&name.as_str()) {
                return false;
            }
            let end = start + len;
            match b.get(end) {
                None | Some(b' ' | b'\t' | b'>') => true,
                Some(b'/') => b.get(end + 1) == Some(&b'>'),
                _ => false,
            }
        }
        _ => {
            let end = crate::inlines::match_open_tag(b, 0)
                .or_else(|| crate::inlines::match_closing_tag(b, 0));
            end.is_some_and(|e| b[e..].iter().all(|&c| is_space_or_tab(c)))
        }
    }
}

/// Whether a line closes an HTML block of type 1 to 5 (§4.6).
fn html_block_closes(t: u8, s: &str) -> bool {
    match t {
        1 => {
            let lower = s.to_ascii_lowercase();
            ["</script>", "</pre>", "</textarea>", "</style>"]
                .iter()
                .any(|e| lower.contains(e))
        }
        2 => s.contains("-->"),
        3 => s.contains("?>"),
        4 => s.contains('>'),
        5 => s.contains("]]>"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_sequences() {
        assert_eq!(strip_closing_sequence("foo #"), "foo");
        assert_eq!(strip_closing_sequence("foo#"), "foo#");
        assert_eq!(strip_closing_sequence("#"), "");
        assert_eq!(strip_closing_sequence("foo # #"), "foo #");
        assert_eq!(strip_closing_sequence("foo   "), "foo   ");
    }
}
