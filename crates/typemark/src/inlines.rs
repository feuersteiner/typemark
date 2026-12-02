//! Inline parsing: CommonMark 0.31.2 §6 plus underline (MD-14).
//!
//! The algorithm is the one of the CommonMark spec's appendix "A parsing
//! strategy" (delimiter stack, bracket stack, "process emphasis"), in the
//! shape of the commonmark.js reference implementation, with every node
//! recording its source range.

use std::collections::HashMap;

use crate::chars::{
    is_ascii_punctuation, is_unicode_punctuation, is_unicode_whitespace, match_entity, unescape,
};
use crate::tree::{Image, Inline, Link, Range};

const NONE: usize = usize::MAX;

const MAX_DESTINATION_PARENS: usize = 32;

/// The deepest emphasis, underline, links and images can nest. CommonMark
/// sets no limit; like [`crate::blocks::MAX_BLOCK_DEPTH`] this keeps every
/// tree shallow enough for recursive walks on a small stack. Delimiters or
/// brackets that would nest deeper stay text.
pub(crate) const MAX_INLINE_DEPTH: usize = 64;

/// Where a byte of block content came from in the source text.
#[derive(Clone, Copy, Debug)]
pub(crate) struct MapEntry {
    /// Source offset of the byte.
    pub s: usize,
    /// Width in source bytes: 1 for a character byte, the line ending's length
    /// for an LF that stands for a line ending, and 0 for a space that stands
    /// for part of a tab.
    pub w: usize,
    /// The byte is an LF that stands for a line ending.
    pub nl: bool,
}

/// A link reference definition's target.
#[derive(Clone, Debug)]
pub(crate) struct RefTarget {
    pub destination: String,
    pub title: Option<String>,
}

/// Link reference definitions by normalised label.
pub(crate) type RefMap = HashMap<String, RefTarget>;

/// What the tree does not record about a link or image, keyed by the offset
/// of its first character: whether it came from a reference, and for an image
/// its description (which the tree reduces to `alt`). Reference and raw HTML
/// checks need both.
#[derive(Clone, Debug, Default)]
pub(crate) struct LinkMeta {
    pub via_ref: bool,
    pub description: Vec<Inline>,
    /// An image's title, which the tree discards (MD-16); kept for rendering
    /// the CommonMark examples in tests.
    #[cfg(test)]
    pub title: Option<String>,
}

/// Side table of [`LinkMeta`] by start offset.
pub(crate) type MetaTable = HashMap<usize, LinkMeta>;

/// Normalises a link label for matching (§4.7): strip the brackets, trim,
/// collapse internal whitespace, and case-fold.
pub(crate) fn normalize_label(label: &str) -> String {
    let inner = label
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(label);
    let mut collapsed = String::with_capacity(inner.len());
    for word in inner
        .split([' ', '\t', '\r', '\n'])
        .filter(|w| !w.is_empty())
    {
        if !collapsed.is_empty() {
            collapsed.push(' ');
        }
        collapsed.push_str(word);
    }
    collapsed.to_lowercase().to_uppercase()
}

fn is_ws_char(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | 0x0B | 0x0C | b'\r')
}

/// Scanning helpers shared by inline parsing and link reference definitions.
struct Scanner<'a> {
    s: &'a str,
    pos: usize,
}

impl<'a> Scanner<'a> {
    fn bytes(&self) -> &'a [u8] {
        self.s.as_bytes()
    }

    fn peek(&self) -> Option<u8> {
        self.bytes().get(self.pos).copied()
    }

    /// ` *(?:\n *)?`
    fn spnl(&mut self) {
        let b = self.bytes();
        while b.get(self.pos) == Some(&b' ') {
            self.pos += 1;
        }
        if b.get(self.pos) == Some(&b'\n') {
            self.pos += 1;
            while b.get(self.pos) == Some(&b' ') {
                self.pos += 1;
            }
        }
    }

    /// A link label of at most 999 characters; returns its length including
    /// brackets, or 0.
    fn link_label(&mut self) -> usize {
        let b = self.bytes();
        if b.get(self.pos) != Some(&b'[') {
            return 0;
        }
        let mut i = self.pos + 1;
        let mut chars = 0usize;
        loop {
            let Some(&c) = b.get(i) else { return 0 };
            match c {
                b']' => break,
                b'[' => return 0,
                b'\\' => {
                    let Some(next) = self.s[i + 1..].chars().next() else {
                        return 0;
                    };
                    i += 1 + next.len_utf8();
                    chars += 2;
                }
                _ => {
                    let ch = self.s[i..].chars().next().map_or(1, char::len_utf8);
                    i += ch;
                    chars += 1;
                }
            }
            if chars > 999 {
                return 0;
            }
        }
        let len = i + 1 - self.pos;
        self.pos = i + 1;
        len
    }

    /// A link destination (§6.3), returned decoded but not percent-encoded.
    fn link_destination(&mut self) -> Option<String> {
        let b = self.bytes();
        if b.get(self.pos) == Some(&b'<') {
            let mut i = self.pos + 1;
            loop {
                match b.get(i) {
                    Some(b'>') => {
                        let raw = &self.s[self.pos + 1..i];
                        self.pos = i + 1;
                        return Some(unescape(raw));
                    }
                    Some(b'<') | Some(b'\n') | None => return None,
                    Some(b'\\') => {
                        // `\\.`: a backslash and any character but a line ending.
                        match self.s[i + 1..].chars().next() {
                            Some('\n') | None => return None,
                            Some(c) => i += 1 + c.len_utf8(),
                        }
                    }
                    Some(_) => i += 1,
                }
            }
        }
        let save = self.pos;
        let mut open = 0usize;
        let mut last = None;
        while let Some(c) = b.get(self.pos).copied() {
            last = Some(c);
            if c == b'\\'
                && b.get(self.pos + 1)
                    .is_some_and(|&n| is_ascii_punctuation(n))
            {
                self.pos += 2;
            } else if c == b'(' {
                // CommonMark allows a limit on nested parentheses (§6.3);
                // like cmark, allow 32 levels, which also bounds the cost of
                // scanning unclosed destinations.
                if open >= MAX_DESTINATION_PARENS {
                    self.pos = save;
                    return None;
                }
                self.pos += 1;
                open += 1;
            } else if c == b')' {
                if open < 1 {
                    break;
                }
                self.pos += 1;
                open -= 1;
            } else if is_ws_char(c) {
                break;
            } else {
                self.pos += 1;
            }
            last = None;
        }
        if self.pos == save && last != Some(b')') {
            return None;
        }
        if open != 0 {
            self.pos = save;
            return None;
        }
        Some(unescape(&self.s[save..self.pos]))
    }

    /// A link title (§6.3), returned decoded without its delimiters.
    fn link_title(&mut self) -> Option<String> {
        let b = self.bytes();
        let open = *b.get(self.pos)?;
        let close = match open {
            b'"' => b'"',
            b'\'' => b'\'',
            b'(' => b')',
            _ => return None,
        };
        let mut i = self.pos + 1;
        loop {
            let c = *b.get(i)?;
            if c == b'\\' {
                let next = self.s[i + 1..].chars().next()?;
                i += 1 + next.len_utf8();
            } else if c == close {
                break;
            } else if open == b'(' && c == b'(' {
                return None;
            } else {
                i += 1;
            }
        }
        let raw = &self.s[self.pos + 1..i];
        self.pos = i + 1;
        Some(unescape(raw))
    }

    /// `^ *(?:\n|$)`
    fn space_at_end_of_line(&mut self) -> bool {
        let b = self.bytes();
        let mut i = self.pos;
        while b.get(i) == Some(&b' ') {
            i += 1;
        }
        match b.get(i) {
            None => {
                self.pos = i;
                true
            }
            Some(b'\n') => {
                self.pos = i + 1;
                true
            }
            _ => false,
        }
    }
}

/// A link reference definition parsed from the start of block content.
pub(crate) struct ParsedReference {
    /// Bytes of content consumed, through the definition's line ending.
    pub consumed: usize,
    /// The label as written, with brackets.
    pub raw_label: String,
    pub destination: String,
    pub title: Option<String>,
}

/// Parses a link reference definition at the start of `s` (§4.7).
pub(crate) fn parse_reference(s: &str) -> Option<ParsedReference> {
    let mut sc = Scanner { s, pos: 0 };
    let label_len = sc.link_label();
    if label_len == 0 {
        return None;
    }
    let raw_label = s[..label_len].to_string();
    if sc.peek() != Some(b':') {
        return None;
    }
    sc.pos += 1;
    sc.spnl();
    let destination = sc.link_destination()?;
    let before_title = sc.pos;
    sc.spnl();
    let mut title = None;
    if sc.pos != before_title {
        title = sc.link_title();
    }
    if title.is_none() {
        sc.pos = before_title;
    }
    let mut at_line_end = true;
    if !sc.space_at_end_of_line() {
        if title.is_none() {
            at_line_end = false;
        } else {
            title = None;
            sc.pos = before_title;
            at_line_end = sc.space_at_end_of_line();
        }
    }
    if !at_line_end {
        return None;
    }
    if normalize_label(&raw_label).is_empty() {
        return None;
    }
    Some(ParsedReference {
        consumed: sc.pos,
        raw_label,
        destination,
        title,
    })
}

#[derive(Clone, Debug)]
enum Kind {
    Root,
    Text(String),
    SoftBreak,
    HardBreak,
    Code(String),
    Emph,
    Strong,
    Underline,
    Link {
        destination: String,
        title: String,
        via_ref: bool,
        image: bool,
    },
    Html(String),
}

#[derive(Clone, Debug)]
struct Node {
    kind: Kind,
    s: usize,
    e: usize,
    parent: usize,
    first: usize,
    last: usize,
    prev: usize,
    next: usize,
    /// 1 for a leaf, otherwise 1 more than the highest child.
    height: usize,
}

#[derive(Clone, Copy, Debug)]
struct Delim {
    cc: u8,
    numdelims: usize,
    origdelims: usize,
    node: usize,
    prev: usize,
    next: usize,
    can_open: bool,
    can_close: bool,
}

#[derive(Clone, Copy, Debug)]
struct Bracket {
    node: usize,
    prev: usize,
    prev_delim: usize,
    index: usize,
    image: bool,
    active: bool,
    bracket_after: bool,
    /// The greatest height among the root nodes after this bracket's node,
    /// kept up to date as nodes are appended so the MD-15 limit check is
    /// constant time. Nodes later moved into a link are dominated by that
    /// link, so this equals the greatest height among the current siblings.
    max_after: usize,
    id: usize,
}

struct Parser<'a> {
    subject: &'a str,
    pos: usize,
    typemark: bool,
    refmap: &'a RefMap,
    nodes: Vec<Node>,
    delims: Vec<Delim>,
    top_delim: usize,
    brackets: Vec<Bracket>,
    top_bracket: usize,
    /// Non-image brackets with an id below this are inactive: a link was
    /// formed after they were opened (no links in links).
    link_floor: usize,
    /// Backtick runs by length: their end offsets, in order.
    tick_runs: Option<HashMap<usize, Vec<usize>>>,
    /// Searches for these terminators found none at or after the offset.
    no_terminator: [Option<usize>; 4],
}

const ROOT: usize = 0;

impl<'a> Parser<'a> {
    fn new(subject: &'a str, refmap: &'a RefMap, typemark: bool) -> Parser<'a> {
        Parser {
            subject,
            pos: 0,
            typemark,
            refmap,
            nodes: vec![Node {
                kind: Kind::Root,
                s: 0,
                e: subject.len(),
                parent: NONE,
                first: NONE,
                last: NONE,
                prev: NONE,
                next: NONE,
                height: 1,
            }],
            delims: Vec::new(),
            top_delim: NONE,
            brackets: Vec::new(),
            top_bracket: NONE,
            link_floor: 0,
            tick_runs: None,
            no_terminator: [None; 4],
        }
    }

    fn bytes(&self) -> &'a [u8] {
        self.subject.as_bytes()
    }

    fn peek(&self) -> Option<u8> {
        self.bytes().get(self.pos).copied()
    }

    // ---- arena

    fn new_node(&mut self, kind: Kind, s: usize, e: usize) -> usize {
        self.nodes.push(Node {
            kind,
            s,
            e,
            parent: NONE,
            first: NONE,
            last: NONE,
            prev: NONE,
            next: NONE,
            height: 1,
        });
        self.nodes.len() - 1
    }

    fn append_child(&mut self, parent: usize, child: usize) {
        self.unlink(child);
        if parent == ROOT && self.top_bracket != NONE {
            let h = self.nodes[child].height;
            let top = &mut self.brackets[self.top_bracket];
            top.max_after = top.max_after.max(h);
        }
        let last = self.nodes[parent].last;
        self.nodes[child].parent = parent;
        self.nodes[child].prev = last;
        if last == NONE {
            self.nodes[parent].first = child;
        } else {
            self.nodes[last].next = child;
        }
        self.nodes[parent].last = child;
    }

    fn unlink(&mut self, node: usize) {
        let Node {
            parent, prev, next, ..
        } = self.nodes[node];
        if prev != NONE {
            self.nodes[prev].next = next;
        } else if parent != NONE {
            self.nodes[parent].first = next;
        }
        if next != NONE {
            self.nodes[next].prev = prev;
        } else if parent != NONE {
            self.nodes[parent].last = prev;
        }
        self.nodes[node].parent = NONE;
        self.nodes[node].prev = NONE;
        self.nodes[node].next = NONE;
    }

    fn insert_after(&mut self, node: usize, sibling: usize) {
        self.unlink(sibling);
        let next = self.nodes[node].next;
        let parent = self.nodes[node].parent;
        self.nodes[sibling].next = next;
        self.nodes[sibling].prev = node;
        self.nodes[sibling].parent = parent;
        self.nodes[node].next = sibling;
        if next != NONE {
            self.nodes[next].prev = sibling;
        } else if parent != NONE {
            self.nodes[parent].last = sibling;
        }
    }

    /// The greatest height among the siblings after `from` and before `to`
    /// (`NONE` for the end), or 0.
    fn height_between(&self, from: usize, to: usize) -> usize {
        let mut h = 0;
        let mut n = self.nodes[from].next;
        while n != NONE && n != to {
            h = h.max(self.nodes[n].height);
            n = self.nodes[n].next;
        }
        h
    }

    fn children_height(&self, parent: usize) -> usize {
        let mut h = 0;
        let mut n = self.nodes[parent].first;
        while n != NONE {
            h = h.max(self.nodes[n].height);
            n = self.nodes[n].next;
        }
        h
    }

    fn text(&mut self, literal: String, s: usize, e: usize) -> usize {
        let n = self.new_node(Kind::Text(literal), s, e);
        self.append_child(ROOT, n);
        n
    }

    // ---- parsing

    fn parse(&mut self) {
        while self.parse_inline() {}
        self.process_emphasis(NONE);
    }

    fn parse_inline(&mut self) -> bool {
        let Some(c) = self.peek() else {
            return false;
        };
        let res = match c {
            b'\n' => self.parse_newline(),
            b'\\' => self.parse_backslash(),
            b'`' => self.parse_backticks(),
            b'*' | b'_' => self.handle_delim(c),
            b'+' => self.typemark && self.handle_delim(c),
            b'[' => self.parse_open_bracket(),
            b'!' => self.parse_bang(),
            b']' => self.parse_close_bracket(),
            b'<' => self.parse_autolink() || self.parse_html_tag(),
            b'&' => self.parse_entity(),
            _ => self.parse_string(),
        };
        if !res {
            self.pos += 1;
            self.text((c as char).to_string(), self.pos - 1, self.pos);
        }
        true
    }

    fn parse_string(&mut self) -> bool {
        let b = self.bytes();
        let start = self.pos;
        let mut i = start;
        while i < b.len()
            && !matches!(
                b[i],
                b'\n' | b'`' | b'[' | b']' | b'\\' | b'!' | b'<' | b'&' | b'*' | b'_' | b'+'
            )
        {
            i += 1;
        }
        if i == start {
            return false;
        }
        self.pos = i;
        self.text(self.subject[start..i].to_string(), start, i);
        true
    }

    /// A line ending (§6.7, §6.8, MD-17). Only spaces written literally just
    /// before it count: they leave the preceding text and belong to the
    /// break, and two or more make it hard. A space decoded from a character
    /// reference stays text.
    fn parse_newline(&mut self) -> bool {
        let nl = self.pos;
        self.pos += 1;
        let spaces = self.subject.as_bytes()[..nl]
            .iter()
            .rev()
            .take_while(|&&c| c == b' ')
            .count();
        let mut start = nl;
        let last = self.nodes[ROOT].last;
        if spaces > 0 && last != NONE && self.nodes[last].e == nl {
            if let Kind::Text(lit) = &self.nodes[last].kind {
                // Literal spaces are never split across text nodes, and a
                // text node made by `parse_string` holds them as written.
                if lit.len() >= spaces
                    && lit.as_bytes()[lit.len() - spaces..]
                        .iter()
                        .all(|&c| c == b' ')
                {
                    let kept = lit[..lit.len() - spaces].to_string();
                    self.nodes[last].e -= spaces;
                    start = self.nodes[last].e;
                    if kept.is_empty() {
                        self.unlink(last);
                    } else {
                        self.nodes[last].kind = Kind::Text(kept);
                    }
                }
            }
        }
        let kind = if start < nl && spaces >= 2 {
            Kind::HardBreak
        } else {
            Kind::SoftBreak
        };
        let n = self.new_node(kind, start, nl + 1);
        self.append_child(ROOT, n);
        self.skip_spaces();
        true
    }

    fn skip_spaces(&mut self) {
        while self.peek() == Some(b' ') {
            self.pos += 1;
        }
    }

    fn parse_backslash(&mut self) -> bool {
        let bs = self.pos;
        self.pos += 1;
        match self.peek() {
            Some(b'\n') => {
                self.pos += 1;
                let n = self.new_node(Kind::HardBreak, bs, self.pos);
                self.append_child(ROOT, n);
                self.skip_spaces();
            }
            Some(c) if is_ascii_punctuation(c) => {
                self.text((c as char).to_string(), bs, bs + 2);
                self.pos += 1;
            }
            _ => {
                self.text("\\".to_string(), bs, bs + 1);
            }
        }
        true
    }

    fn tick_runs(&mut self) -> &HashMap<usize, Vec<usize>> {
        let b = self.bytes();
        self.tick_runs.get_or_insert_with(|| {
            let mut runs: HashMap<usize, Vec<usize>> = HashMap::new();
            let mut i = 0;
            while i < b.len() {
                if b[i] == b'`' {
                    let start = i;
                    while i < b.len() && b[i] == b'`' {
                        i += 1;
                    }
                    runs.entry(i - start).or_default().push(i);
                } else {
                    i += 1;
                }
            }
            runs
        })
    }

    fn parse_backticks(&mut self) -> bool {
        let start = self.pos;
        let b = self.bytes();
        let mut i = start;
        while b.get(i) == Some(&b'`') {
            i += 1;
        }
        let n = i - start;
        let after_open = i;
        // The first later run of exactly n backticks closes the span.
        let close_end = self.tick_runs().get(&n).and_then(|ends| {
            let k = ends.partition_point(|&e| e <= after_open);
            ends.get(k).copied()
        });
        if let Some(end) = close_end {
            let raw = &self.subject[after_open..end - n];
            let mut contents = raw.replace('\n', " ");
            if !contents.is_empty()
                && contents.bytes().any(|c| c != b' ')
                && contents.starts_with(' ')
                && contents.ends_with(' ')
            {
                contents = contents[1..contents.len() - 1].to_string();
            }
            self.pos = end;
            let node = self.new_node(Kind::Code(contents), start, end);
            self.append_child(ROOT, node);
            return true;
        }
        self.pos = after_open;
        self.text(
            self.subject[start..after_open].to_string(),
            start,
            after_open,
        );
        true
    }

    fn parse_autolink(&mut self) -> bool {
        let start = self.pos;
        let rest = &self.subject[start..];
        let (len, destination) = if let Some(len) = match_email_autolink(rest) {
            (len, format!("mailto:{}", &rest[1..len - 1]))
        } else if let Some(len) = match_uri_autolink(rest) {
            (len, rest[1..len - 1].to_string())
        } else {
            return false;
        };
        let end = start + len;
        self.pos = end;
        let link = self.new_node(
            Kind::Link {
                destination,
                title: String::new(),
                via_ref: false,
                image: false,
            },
            start,
            end,
        );
        self.append_child(ROOT, link);
        let t = self.new_node(
            Kind::Text(self.subject[start + 1..end - 1].to_string()),
            start + 1,
            end - 1,
        );
        self.append_child(link, t);
        true
    }

    fn parse_html_tag(&mut self) -> bool {
        let start = self.pos;
        let Some(len) = match_html_tag(self.subject, start, &mut self.no_terminator) else {
            return false;
        };
        self.pos = start + len;
        let n = self.new_node(
            Kind::Html(self.subject[start..start + len].to_string()),
            start,
            start + len,
        );
        self.append_child(ROOT, n);
        true
    }

    fn parse_entity(&mut self) -> bool {
        let start = self.pos;
        let Some((len, decoded)) = match_entity(&self.subject[start..]) else {
            return false;
        };
        self.pos = start + len;
        self.text(decoded, start, start + len);
        true
    }

    fn char_before(&self, pos: usize) -> char {
        self.subject[..pos].chars().next_back().unwrap_or('\n')
    }

    fn char_at(&self, pos: usize) -> char {
        self.subject[pos..].chars().next().unwrap_or('\n')
    }

    fn handle_delim(&mut self, cc: u8) -> bool {
        let start = self.pos;
        let b = self.bytes();
        let mut i = start;
        while b.get(i) == Some(&cc) {
            i += 1;
        }
        let numdelims = i - start;
        if numdelims == 0 {
            return false;
        }
        let before = self.char_before(start);
        let after = self.char_at(i);
        let after_ws = is_unicode_whitespace(after);
        let after_punct = is_unicode_punctuation(after);
        let before_ws = is_unicode_whitespace(before);
        let before_punct = is_unicode_punctuation(before);
        let left = !after_ws && (!after_punct || before_ws || before_punct);
        let right = !before_ws && (!before_punct || after_ws || after_punct);
        let (can_open, can_close) = if cc == b'_' {
            (
                left && (!right || before_punct),
                right && (!left || after_punct),
            )
        } else {
            (left, right)
        };
        self.pos = i;
        let literal = self.subject[start..i].to_string();
        let node = self.text(literal, start, i);
        if cc == b'+' && numdelims != 2 {
            return true;
        }
        if can_open || can_close {
            self.delims.push(Delim {
                cc,
                numdelims,
                origdelims: numdelims,
                node,
                prev: self.top_delim,
                next: NONE,
                can_open,
                can_close,
            });
            let d = self.delims.len() - 1;
            if self.top_delim != NONE {
                self.delims[self.top_delim].next = d;
            }
            self.top_delim = d;
        }
        true
    }

    fn remove_delimiter(&mut self, d: usize) {
        let Delim { prev, next, .. } = self.delims[d];
        if prev != NONE {
            self.delims[prev].next = next;
        }
        if next == NONE {
            self.top_delim = prev;
        } else {
            self.delims[next].prev = prev;
        }
    }

    fn process_emphasis(&mut self, stack_bottom: usize) {
        let mut openers_bottom = [stack_bottom; 15];
        // Find the first delimiter above `stack_bottom`. Delimiter indices grow
        // up the stack, so the walk stops at the bottom instead of scanning the
        // whole stack when nothing lies above it; it visits only delimiters
        // that this call removes, which keeps parsing linear.
        let above = |d: usize| d != NONE && (stack_bottom == NONE || d > stack_bottom);
        let mut closer = if above(self.top_delim) {
            self.top_delim
        } else {
            NONE
        };
        while closer != NONE && above(self.delims[closer].prev) {
            closer = self.delims[closer].prev;
        }
        while closer != NONE {
            let cd = self.delims[closer];
            if !cd.can_close {
                closer = cd.next;
                continue;
            }
            let cc = cd.cc;
            let index = match cc {
                b'_' => 2 + if cd.can_open { 3 } else { 0 } + cd.origdelims % 3,
                b'*' => 8 + if cd.can_open { 3 } else { 0 } + cd.origdelims % 3,
                _ => 14,
            };
            let mut opener = cd.prev;
            let mut found = false;
            while opener != NONE && opener != stack_bottom && opener != openers_bottom[index] {
                let od = self.delims[opener];
                let odd = cc != b'+'
                    && (cd.can_open || od.can_close)
                    && cd.origdelims % 3 != 0
                    && (od.origdelims + cd.origdelims) % 3 == 0;
                if od.cc == cc && od.can_open && !odd {
                    found = true;
                    break;
                }
                opener = od.prev;
            }
            if found && self.height_between(self.delims[opener].node, cd.node) >= MAX_INLINE_DEPTH {
                // Nesting deeper would exceed the limit: leave the closer unmatched.
                found = false;
            }
            let old_closer = closer;
            if !found {
                closer = cd.next;
            } else {
                let od = self.delims[opener];
                let use_delims = if cc == b'+' || (cd.numdelims >= 2 && od.numdelims >= 2) {
                    2
                } else {
                    1
                };
                let opener_inl = od.node;
                let closer_inl = cd.node;
                self.delims[opener].numdelims -= use_delims;
                self.delims[closer].numdelims -= use_delims;
                for n in [opener_inl, closer_inl] {
                    if let Kind::Text(lit) = &mut self.nodes[n].kind {
                        let keep = lit.len().saturating_sub(use_delims);
                        lit.truncate(keep);
                    }
                }
                let kind = if cc == b'+' {
                    Kind::Underline
                } else if use_delims == 1 {
                    Kind::Emph
                } else {
                    Kind::Strong
                };
                self.nodes[opener_inl].e -= use_delims;
                let s = self.nodes[opener_inl].e;
                let e = self.nodes[closer_inl].s + use_delims;
                self.nodes[closer_inl].s += use_delims;
                let emph = self.new_node(kind, s, e);
                self.nodes[emph].height = 1 + self.height_between(opener_inl, closer_inl);
                let mut tmp = self.nodes[opener_inl].next;
                while tmp != NONE && tmp != closer_inl {
                    let next = self.nodes[tmp].next;
                    self.append_child(emph, tmp);
                    tmp = next;
                }
                self.insert_after(opener_inl, emph);
                // Remove the delimiters between opener and closer.
                if self.delims[opener].next != closer {
                    self.delims[opener].next = closer;
                    self.delims[closer].prev = opener;
                }
                if self.delims[opener].numdelims == 0 {
                    self.unlink(opener_inl);
                    self.remove_delimiter(opener);
                }
                if self.delims[closer].numdelims == 0 {
                    self.unlink(closer_inl);
                    let next = self.delims[closer].next;
                    self.remove_delimiter(closer);
                    closer = next;
                }
            }
            if !found {
                openers_bottom[index] = self.delims[old_closer].prev;
                if !self.delims[old_closer].can_open {
                    self.remove_delimiter(old_closer);
                }
            }
        }
        while self.top_delim != NONE && self.top_delim != stack_bottom {
            self.remove_delimiter(self.top_delim);
        }
    }

    fn add_bracket(&mut self, node: usize, index: usize, image: bool) {
        if self.top_bracket != NONE {
            self.brackets[self.top_bracket].bracket_after = true;
        }
        let id = self.brackets.len();
        self.brackets.push(Bracket {
            node,
            prev: self.top_bracket,
            prev_delim: self.top_delim,
            index,
            image,
            active: true,
            bracket_after: false,
            max_after: 0,
            id,
        });
        self.top_bracket = id;
    }

    /// Pops the top bracket. Everything after it is also after the bracket
    /// below, so that one's maximum takes `carry`, the greatest height left
    /// behind at the root.
    fn remove_bracket(&mut self, carry: usize) {
        self.top_bracket = self.brackets[self.top_bracket].prev;
        if self.top_bracket != NONE {
            let below = &mut self.brackets[self.top_bracket];
            below.max_after = below.max_after.max(carry);
        }
    }

    fn parse_open_bracket(&mut self) -> bool {
        let start = self.pos;
        self.pos += 1;
        let node = self.text("[".to_string(), start, start + 1);
        self.add_bracket(node, start, false);
        true
    }

    fn parse_bang(&mut self) -> bool {
        let start = self.pos;
        self.pos += 1;
        if self.peek() == Some(b'[') {
            self.pos += 1;
            let node = self.text("![".to_string(), start, start + 2);
            self.add_bracket(node, start + 1, true);
        } else {
            self.text("!".to_string(), start, start + 1);
        }
        true
    }

    fn parse_close_bracket(&mut self) -> bool {
        let opener_max = |p: &Self| p.brackets[p.top_bracket].max_after;
        self.pos += 1;
        let start = self.pos;
        if self.top_bracket == NONE {
            self.text("]".to_string(), start - 1, start);
            return true;
        }
        let opener = self.brackets[self.top_bracket];
        let active = opener.active && (opener.image || opener.id >= self.link_floor);
        if !active {
            self.text("]".to_string(), start - 1, start);
            self.remove_bracket(self.brackets[self.top_bracket].max_after);
            return true;
        }
        let is_image = opener.image;
        let save = self.pos;
        let mut matched = None;

        if self.peek() == Some(b'(') {
            let mut sc = Scanner {
                s: self.subject,
                pos: self.pos + 1,
            };
            sc.spnl();
            if let Some(dest) = sc.link_destination() {
                sc.spnl();
                let mut title = None;
                if sc.pos > 0 && is_ws_char(sc.bytes()[sc.pos - 1]) {
                    title = sc.link_title();
                }
                sc.spnl();
                if sc.peek() == Some(b')') {
                    self.pos = sc.pos + 1;
                    matched = Some((dest, title.unwrap_or_default(), false));
                }
            }
        }

        if matched.is_none() {
            let before_label = self.pos;
            let mut sc = Scanner {
                s: self.subject,
                pos: self.pos,
            };
            let n = sc.link_label();
            self.pos = sc.pos;
            let reflabel = if n > 2 {
                Some(&self.subject[before_label..before_label + n])
            } else if !opener.bracket_after {
                Some(&self.subject[opener.index..start])
            } else {
                None
            };
            if n == 0 {
                self.pos = save;
            }
            if let Some(label) = reflabel {
                if let Some(target) = self.refmap.get(&normalize_label(label)) {
                    matched = Some((
                        target.destination.clone(),
                        target.title.clone().unwrap_or_default(),
                        true,
                    ));
                }
            }
        }

        let Some((destination, title, via_ref)) = matched else {
            self.remove_bracket(opener_max(self));
            self.pos = start;
            self.text("]".to_string(), start - 1, start);
            return true;
        };
        if opener_max(self) >= MAX_INLINE_DEPTH {
            // Nesting deeper would exceed the limit: the bracket stays text.
            self.remove_bracket(opener_max(self));
            self.pos = start;
            self.text("]".to_string(), start - 1, start);
            return true;
        }
        let s = self.nodes[opener.node].s;
        let node = self.new_node(
            Kind::Link {
                destination,
                title,
                via_ref,
                image: is_image,
            },
            s,
            self.pos,
        );
        let mut tmp = self.nodes[opener.node].next;
        while tmp != NONE {
            let next = self.nodes[tmp].next;
            self.append_child(node, tmp);
            tmp = next;
        }
        self.append_child(ROOT, node);
        self.process_emphasis(opener.prev_delim);
        self.nodes[node].height = 1 + self.children_height(node);
        self.remove_bracket(self.nodes[node].height);
        self.unlink(opener.node);
        if !is_image {
            self.link_floor = self.brackets.len();
        }
        true
    }
}

/// `<local@domain>` email autolink (§6.5); returns the length.
fn match_email_autolink(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.first() != Some(&b'<') {
        return None;
    }
    let mut i = 1;
    while i < b.len() && (b[i].is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b[i])) {
        i += 1;
    }
    if i == 1 || b.get(i) != Some(&b'@') {
        return None;
    }
    i += 1;
    loop {
        let start = i;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-') {
            i += 1;
        }
        let label = &b[start..i];
        if label.is_empty()
            || label.len() > 63
            || !label[0].is_ascii_alphanumeric()
            || !label[label.len() - 1].is_ascii_alphanumeric()
        {
            return None;
        }
        match b.get(i) {
            Some(b'.') => i += 1,
            Some(b'>') => return Some(i + 1),
            _ => return None,
        }
    }
}

/// `<scheme:...>` URI autolink (§6.5); returns the length.
fn match_uri_autolink(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.first() != Some(&b'<') || !b.get(1).is_some_and(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let mut i = 2;
    while i < b.len() && (b[i].is_ascii_alphanumeric() || matches!(b[i], b'.' | b'+' | b'-')) {
        i += 1;
    }
    let scheme = i - 1;
    if !(2..=32).contains(&scheme) || b.get(i) != Some(&b':') {
        return None;
    }
    i += 1;
    while i < b.len() && !matches!(b[i], b'<' | b'>') && b[i] > 0x20 {
        i += 1;
    }
    (b.get(i) == Some(&b'>')).then_some(i + 1)
}

/// Skips the whitespace allowed inside a tag (MD-1): spaces, tabs, and up to
/// one line ending.
fn skip_html_ws(b: &[u8], mut i: usize) -> usize {
    let mut line_ending = false;
    while i < b.len() {
        match b[i] {
            b' ' | b'\t' => {}
            b'\n' if !line_ending => line_ending = true,
            _ => break,
        }
        i += 1;
    }
    i
}

/// An open tag at `i` (`<` tag-name attributes `/`? `>`), returning its end.
pub(crate) fn match_open_tag(b: &[u8], i: usize) -> Option<usize> {
    if b.get(i) != Some(&b'<') || !b.get(i + 1).is_some_and(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let mut j = i + 2;
    while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'-') {
        j += 1;
    }
    loop {
        // attribute: whitespace, name, optional value specification
        let k = skip_html_ws(b, j);
        if k > j
            && b.get(k)
                .is_some_and(|&c| c.is_ascii_alphabetic() || c == b'_' || c == b':')
        {
            let mut m = k + 1;
            while m < b.len()
                && (b[m].is_ascii_alphanumeric() || matches!(b[m], b':' | b'.' | b'_' | b'-'))
            {
                m += 1;
            }
            j = m;
            let v = skip_html_ws(b, m);
            if b.get(v) == Some(&b'=') {
                let v = skip_html_ws(b, v + 1);
                match b.get(v) {
                    Some(&q @ (b'"' | b'\'')) => {
                        let close = b[v + 1..].iter().position(|&c| c == q)?;
                        j = v + 1 + close + 1;
                    }
                    Some(_) => {
                        let mut u = v;
                        while u < b.len()
                            && !matches!(b[u], b'"' | b'\'' | b'=' | b'<' | b'>' | b'`')
                            && b[u] > 0x20
                        {
                            u += 1;
                        }
                        if u == v {
                            return None;
                        }
                        j = u;
                    }
                    None => return None,
                }
            }
            continue;
        }
        break;
    }
    let mut k = skip_html_ws(b, j);
    if b.get(k) == Some(&b'/') {
        k += 1;
    }
    (b.get(k) == Some(&b'>')).then_some(k + 1)
}

/// A closing tag at `i` (`</` tag-name whitespace `>`), returning its end.
pub(crate) fn match_closing_tag(b: &[u8], i: usize) -> Option<usize> {
    if b.get(i) != Some(&b'<')
        || b.get(i + 1) != Some(&b'/')
        || !b.get(i + 2).is_some_and(|c| c.is_ascii_alphabetic())
    {
        return None;
    }
    let mut j = i + 3;
    while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'-') {
        j += 1;
    }
    let k = skip_html_ws(b, j);
    (b.get(k) == Some(&b'>')).then_some(k + 1)
}

fn find(b: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    if from > b.len() {
        return None;
    }
    b[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| from + p)
}

/// Raw inline HTML at `start` (§6.6); returns its length. `no_terminator`
/// remembers searches for `-->`, `?>`, `]]>` and `>` that failed, so that a
/// later search from a later position fails at once.
fn match_html_tag(s: &str, start: usize, no_terminator: &mut [Option<usize>; 4]) -> Option<usize> {
    let b = s.as_bytes();
    if let Some(end) = match_open_tag(b, start).or_else(|| match_closing_tag(b, start)) {
        return Some(end - start);
    }
    let rest = &b[start..];
    let mut search = |slot: usize, from: usize, needle: &[u8]| -> Option<usize> {
        if no_terminator[slot].is_some_and(|p| p <= from) {
            return None;
        }
        let r = find(b, from, needle);
        if r.is_none() {
            no_terminator[slot] = Some(from);
        }
        r
    };
    if rest.starts_with(b"<!--") {
        if rest.starts_with(b"<!-->") {
            return Some(5);
        }
        if rest.starts_with(b"<!--->") {
            return Some(6);
        }
        let end = search(0, start + 4, b"-->")?;
        return Some(end + 3 - start);
    }
    if rest.starts_with(b"<?") {
        let end = search(1, start + 2, b"?>")?;
        return Some(end + 2 - start);
    }
    if rest.starts_with(b"<![CDATA[") {
        let end = search(2, start + 9, b"]]>")?;
        return Some(end + 3 - start);
    }
    if rest.starts_with(b"<!") && rest.get(2).is_some_and(|c| c.is_ascii_alphabetic()) {
        let end = search(3, start + 2, b">")?;
        return Some(end + 1 - start);
    }
    None
}

/// Parses `content` (a block's content, with `map` giving the source of each
/// byte) as inline content and returns the inline nodes with source ranges.
pub(crate) fn parse_inlines(
    content: &str,
    map: &[MapEntry],
    refmap: &RefMap,
    typemark: bool,
    meta: &mut MetaTable,
) -> Vec<Inline> {
    // Only spaces and tabs are stripped, with the line endings of the
    // content's first and last lines.
    let strip = [' ', '\t', '\n'];
    let lead = content.len() - content.trim_start_matches(strip).len();
    let subject = content[lead..].trim_end_matches(strip);
    let mut p = Parser::new(subject, refmap, typemark);
    p.parse();
    let conv = Converter { p: &p, map, lead };
    conv.children(ROOT, meta)
}

struct Converter<'a, 'b> {
    p: &'a Parser<'b>,
    map: &'a [MapEntry],
    lead: usize,
}

impl Converter<'_, '_> {
    fn start(&self, i: usize) -> usize {
        match self.map.get(i + self.lead) {
            Some(m) => m.s,
            None => self.map.last().map_or(0, |m| m.s + m.w),
        }
    }

    fn end(&self, i: usize) -> usize {
        if i == 0 {
            return self.start(0);
        }
        match self.map.get(i - 1 + self.lead) {
            Some(m) => m.s + m.w,
            None => self.map.last().map_or(0, |m| m.s + m.w),
        }
    }

    fn range(&self, n: &Node) -> Range {
        if n.e > n.s {
            Range::new(self.start(n.s), self.end(n.e))
        } else {
            let s = self.start(n.s);
            Range::new(s, s)
        }
    }

    fn children(&self, parent: usize, meta: &mut MetaTable) -> Vec<Inline> {
        let mut out: Vec<Inline> = Vec::new();
        let mut c = self.p.nodes[parent].first;
        while c != NONE {
            let node = self.convert(c, meta);
            c = self.p.nodes[c].next;
            let Some(node) = node else { continue };
            if let Inline::Text { range, value } = &node {
                if let Some(Inline::Text {
                    range: last_range,
                    value: last_value,
                }) = out.last_mut()
                {
                    last_value.push_str(value);
                    last_range.end = range.end.max(last_range.end);
                    continue;
                }
            }
            out.push(node);
        }
        out
    }

    fn convert(&self, i: usize, meta: &mut MetaTable) -> Option<Inline> {
        let n = &self.p.nodes[i];
        let range = self.range(n);
        Some(match &n.kind {
            Kind::Root => return None,
            Kind::Text(v) => {
                if v.is_empty() {
                    return None;
                }
                Inline::Text {
                    range,
                    value: v.clone(),
                }
            }
            Kind::SoftBreak => Inline::SoftBreak { range },
            Kind::HardBreak => Inline::HardBreak { range },
            Kind::Code(v) => Inline::Code {
                range,
                value: v.clone(),
            },
            Kind::Emph => Inline::Italic {
                range,
                children: self.children(i, meta),
            },
            Kind::Strong => Inline::Bold {
                range,
                children: self.children(i, meta),
            },
            Kind::Underline => Inline::Underline {
                range,
                children: self.children(i, meta),
            },
            Kind::Html(v) => Inline::HtmlInline {
                range,
                value: v.clone(),
            },
            Kind::Link {
                destination,
                title,
                via_ref,
                image,
            } => {
                let children = self.children(i, meta);
                let title = (!title.is_empty()).then(|| title.clone());
                if *image {
                    let alt = plain_text(&children);
                    let m = LinkMeta {
                        via_ref: *via_ref,
                        description: children,
                        #[cfg(test)]
                        title,
                    };
                    meta.insert(range.start, m);
                    Inline::Image(Image {
                        range,
                        src: destination.clone(),
                        alt: (!alt.is_empty()).then_some(alt),
                        width: None,
                        height: None,
                    })
                } else {
                    meta.insert(
                        range.start,
                        LinkMeta {
                            via_ref: *via_ref,
                            ..LinkMeta::default()
                        },
                    );
                    Inline::Link(Link {
                        range,
                        destination: destination.clone(),
                        title,
                        children,
                    })
                }
            }
        })
    }
}

/// The plain text of inline nodes (MD-16).
pub(crate) fn plain_text(nodes: &[Inline]) -> String {
    let mut s = String::new();
    fn go(nodes: &[Inline], s: &mut String) {
        for n in nodes {
            match n {
                Inline::Text { value, .. }
                | Inline::Code { value, .. }
                | Inline::HtmlInline { value, .. } => s.push_str(value),
                Inline::SoftBreak { .. } | Inline::HardBreak { .. } => s.push('\n'),
                Inline::Image(img) => s.push_str(img.alt.as_deref().unwrap_or("")),
                Inline::Italic { children, .. }
                | Inline::Bold { children, .. }
                | Inline::Underline { children, .. } => go(children, s),
                Inline::Link(l) => go(&l.children, s),
            }
        }
    }
    go(nodes, &mut s);
    s
}

/// The title text of inline nodes (SEC-2).
pub(crate) fn title_text(nodes: &[Inline]) -> String {
    let mut s = String::new();
    fn go(nodes: &[Inline], s: &mut String) {
        for n in nodes {
            match n {
                Inline::Text { value, .. } | Inline::Code { value, .. } => s.push_str(value),
                Inline::SoftBreak { .. } | Inline::HardBreak { .. } => s.push(' '),
                Inline::Image(_) | Inline::HtmlInline { .. } => {}
                Inline::Italic { children, .. }
                | Inline::Bold { children, .. }
                | Inline::Underline { children, .. } => go(children, s),
                Inline::Link(l) => go(&l.children, s),
            }
        }
    }
    go(nodes, &mut s);
    s.trim_matches([' ', '\t']).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_normalise() {
        assert_eq!(normalize_label("[Foo  Bar\n baz]"), "FOO BAR BAZ");
        assert_eq!(normalize_label("[ẞ]"), "SS");
    }

    #[test]
    fn references_parse() {
        let r = parse_reference("[foo]: /url \"title\"\nrest").unwrap();
        assert_eq!(r.consumed, 20);
        assert_eq!(r.destination, "/url");
        assert_eq!(r.title.as_deref(), Some("title"));
        assert!(parse_reference("[foo]: /url \"title\" ok").is_none());
        assert!(parse_reference("[]: /url").is_none());
    }

    #[test]
    fn html_tags() {
        let mut nt = [None; 4];
        assert_eq!(match_html_tag("<a href=\"x\">", 0, &mut nt), Some(12));
        assert_eq!(match_html_tag("</a >", 0, &mut nt), Some(5));
        assert_eq!(match_html_tag("<!-- x -->", 0, &mut nt), Some(10));
        assert_eq!(match_html_tag("<a b=c/>", 0, &mut nt), Some(8));
        assert_eq!(match_html_tag("<a b='c>", 0, &mut nt), None);
    }
}
