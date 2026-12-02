//! Quick fixes: one deterministic edit per diagnostic, for the codes where a
//! single unambiguous edit resolves it. Every candidate is applied to a copy
//! of the text and parsed again before it is offered: it is offered only if
//! its diagnostic disappears and no other diagnostic appears.
//!
//! No fix rewrites a spelling the spec accepts.

use std::collections::HashMap;

use typemark::{
    schema_outline, Block, Code, DeclarationOutline, Diagnostic, FieldType, Node, Property, Range,
    Section, SectionContext, Value,
};

use crate::document::Document;

/// The codes that have a quick fix (see the crate's README for the edits
/// and for why every other code has none).
pub const QUICK_FIXES: &[Code] = &[
    Code::ContentBeforeTitle,
    Code::MisplacedProperty,
    Code::BlankLineRequired,
    Code::InvalidProperty,
    Code::MissingSchema,
    Code::DuplicateRule,
    Code::MissingTitleField,
    Code::InvalidTitleField,
    Code::InvalidDescField,
    Code::MissingField,
    Code::MissingTaskState,
];

#[cfg(test)]
thread_local! {
    /// How many times a fix was looked for, to test that requests are bounded.
    pub(crate) static CANDIDATES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// A quick fix: replace `range` of the source text with `text`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Fix {
    pub(crate) title: String,
    pub(crate) range: Range,
    pub(crate) text: String,
}

fn insert(at: usize, text: impl Into<String>, title: impl Into<String>) -> Option<Fix> {
    Some(Fix {
        title: title.into(),
        range: Range::new(at, at),
        text: text.into(),
    })
}

fn replace(range: Range, text: impl Into<String>, title: impl Into<String>) -> Option<Fix> {
    Some(Fix {
        title: title.into(),
        range,
        text: text.into(),
    })
}

/// The fix a diagnostic would get, before it is verified.
pub(crate) fn candidate(document: &Document, d: &Diagnostic) -> Option<Fix> {
    #[cfg(test)]
    CANDIDATES.with(|n| n.set(n.get() + 1));
    let source = document.parsed.source.as_str();
    let tree = &document.parsed.document;
    let r = d.range;
    match d.code {
        Code::ContentBeforeTitle => {
            let blank = source[r.start..r.end]
                .chars()
                .all(|c| matches!(c, ' ' | '\t' | '\n' | '\r'));
            if !blank {
                return None;
            }
            replace(r, "", "Remove the blank lines before the title")
        }
        Code::MisplacedProperty => insert(r.start, "\\", "Escape the `@` as `\\@`"),
        Code::BlankLineRequired => {
            let ending = line_ending_before(source, r.start)?;
            insert(
                r.start,
                ending,
                "Insert a blank line after the property block",
            )
        }
        Code::InvalidProperty => {
            let (_, property) = property_at(tree, r)?;
            let colon = property.colon()?;
            insert(colon + 1, " ", "Insert a space after the colon")
        }
        Code::MissingSchema => {
            let (context, property) = property_at(tree, r)?;
            let Value::TypeName { value, .. } = &property.value else {
                return None;
            };
            let line = format!("@{value}: title(text)");
            let title = format!("Add the schema property `{line}`");
            insert_property(source, context.section, &line, title)
        }
        Code::DuplicateRule => {
            let (outline_start, decl) = declaration_at(document, r)?;
            let k = decl
                .identifiers
                .iter()
                .position(|i| i.start + outline_start == r.start)?;
            let previous = decl.identifiers.get(k.checked_sub(1)?)?;
            let rule = &source[r.start..r.end];
            replace(
                Range::new(previous.end + outline_start, r.end),
                "",
                format!("Remove the duplicate rule `{rule}`"),
            )
        }
        Code::MissingTitleField => insert(r.start, "title(text) ", "Declare `title(text)`"),
        Code::InvalidTitleField => {
            // Only `?` and the field type decide this check (SCH-3), so the
            // edit removes the `?` and replaces the type; rules stay.
            let (start, decl) = declaration_at(document, r)?;
            decl.open?;
            let field_type = decl.identifiers.first()?;
            replace(
                Range::new(decl.name.end + start, field_type.end + start),
                "(text",
                "Declare `title` as required `text`",
            )
        }
        Code::InvalidDescField => {
            // Only the field type decides this check (SCH-4); `?` and any
            // rules stay as written.
            let (start, decl) = declaration_at(document, r)?;
            let field_type = decl.identifiers.first()?;
            replace(
                Range::new(field_type.start + start, field_type.end + start),
                "markdown",
                "Declare `desc` with the field type `markdown`",
            )
        }
        Code::MissingField => {
            let name = d.argument.as_deref()?;
            let context = tree
                .sections_at(r.start)
                .into_iter()
                .last()
                .filter(|c| c.section.heading.range == r)?;
            let decl = context.schema?.fields.iter().find(|f| f.name == name)?;
            // `desc` comes from a paragraph, and no link or image value can
            // be chosen without inventing a destination.
            let placeholder = match decl.field_type {
                _ if name == "desc" => return None,
                FieldType::Text | FieldType::Markdown => name.to_string(),
                FieldType::Number => "0".to_string(),
                FieldType::Boolean => "false".to_string(),
                FieldType::Link | FieldType::Image => return None,
            };
            let line = format!("@{name}: {placeholder}");
            let title = format!("Add the missing field `@{name}`");
            insert_property(source, context.section, &line, title)
        }
        Code::MissingTaskState => {
            let item = list_item(&tree.children, r)?;
            match item.first()? {
                Block::Paragraph(p) => {
                    insert(p.range.start, "[ ] ", "Add the unchecked task state `[ ]`")
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// The line ending that ends the line before `offset`, a line start.
fn line_ending_before(source: &str, offset: usize) -> Option<&'static str> {
    let before = &source[..offset];
    if before.ends_with("\r\n") {
        Some("\r\n")
    } else if before.ends_with('\n') {
        Some("\n")
    } else if before.ends_with('\r') {
        Some("\r")
    } else {
        None
    }
}

/// The line ending at `offset`, a line end, or `None` at the end of the text.
fn line_ending_at(source: &str, offset: usize) -> Option<&'static str> {
    let after = &source[offset..];
    if after.starts_with("\r\n") {
        Some("\r\n")
    } else if after.starts_with('\n') {
        Some("\n")
    } else if after.starts_with('\r') {
        Some("\r")
    } else {
        None
    }
}

/// Appends a property line to a section's property block, keeping the
/// text's line endings, and keeps the block followed by a blank line or the
/// end of the text (PROP-2).
fn insert_property(source: &str, section: &Section, line: &str, title: String) -> Option<Fix> {
    let at = section
        .properties
        .last()
        .map_or(section.heading.range.end, |p| p.range.end);
    let Some(ending) = line_ending_at(source, at) else {
        let ending = ["\r\n", "\n", "\r"]
            .into_iter()
            .find(|e| source.contains(e))
            .unwrap_or("\n");
        return insert(at, format!("{ending}{line}"), title);
    };
    let next = &source[at + ending.len()..];
    let next_line = next.split(['\n', '\r']).next().unwrap_or_default();
    let blank_follows = next.is_empty() || next_line.chars().all(|c| c == ' ' || c == '\t');
    let text = if blank_follows {
        format!("{ending}{line}")
    } else {
        format!("{ending}{line}{ending}")
    };
    insert(at, text, title)
}

/// The property whose line is exactly `range`, with its section.
fn property_at(tree: &typemark::Document, range: Range) -> Option<(SectionContext<'_>, &Property)> {
    let context = tree.sections_at(range.start).into_iter().last()?;
    let property = context
        .section
        .properties
        .iter()
        .find(|p| p.range == range)?;
    Some((context, property))
}

/// The schema declaration whose identifier or whole range is `range`, read
/// from the value of the property line containing it. Returns the offset
/// the outline's ranges are relative to.
fn declaration_at(document: &Document, range: Range) -> Option<(usize, DeclarationOutline)> {
    let tree = &document.parsed.document;
    let context = tree.sections_at(range.start).into_iter().last()?;
    let property = context
        .section
        .properties
        .iter()
        .find(|p| p.range.start <= range.start && range.end <= p.range.end)?;
    let value = property.value.range();
    let text = &document.parsed.source[value.start..value.end];
    let outline = schema_outline(text);
    let within = |d: &DeclarationOutline| {
        d.range.start + value.start <= range.start && range.end <= d.range.end + value.start
    };
    let decl = outline.declarations.into_iter().find(within)?;
    Some((value.start, decl))
}

/// The blocks of the list item whose range is `range`.
fn list_item(nodes: &[Node], range: Range) -> Option<&[Block]> {
    nodes.iter().find_map(|n| match n {
        Node::Section(s) => list_item(&s.children, range),
        Node::Block(b) => list_item_in(b, range),
        Node::Frontmatter(_) => None,
    })
}

fn list_item_in(block: &Block, range: Range) -> Option<&[Block]> {
    match block {
        Block::List(list) => list.items.iter().find_map(|item| {
            if item.range == range {
                Some(item.children.as_slice())
            } else {
                item.children.iter().find_map(|b| list_item_in(b, range))
            }
        }),
        Block::BlockQuote { children, .. } => children.iter().find_map(|b| list_item_in(b, range)),
        _ => None,
    }
}

/// Whether applying the fix removes the diagnostic without adding any:
/// every diagnostic of the fixed text, mapped back across the edit, must be
/// one of the document's diagnostics other than the one fixed.
pub(crate) fn verified(document: &Document, diagnostic: &Diagnostic, fix: &Fix) -> bool {
    let view_map = crate::position::SourceMap::new(&document.text);
    let start = view_map.text_offset(fix.range.start);
    let end = view_map.text_offset(fix.range.end);
    let mut text = document.text.clone();
    text.replace_range(start..end, &fix.text);
    let fixed = document.parse(&text);

    fn key(d: &Diagnostic) -> (Code, &str, usize, usize) {
        (d.code, d.message.as_str(), d.range.start, d.range.end)
    }
    let mut remaining: HashMap<(Code, &str, usize, usize), usize> = HashMap::new();
    for d in &document.parsed.diagnostics {
        *remaining.entry(key(d)).or_default() += 1;
    }
    match remaining.get_mut(&key(diagnostic)) {
        Some(n) if *n > 0 => *n -= 1,
        _ => return false,
    }
    let inserted = fix.text.len();
    let removed = fix.range.end - fix.range.start;
    let back = |p: usize| {
        if p <= fix.range.start {
            Some(p)
        } else if p >= fix.range.start + inserted {
            Some(p - inserted + removed)
        } else {
            None
        }
    };
    fixed.diagnostics.iter().all(|d| {
        let (Some(s), Some(e)) = (back(d.range.start), back(d.range.end)) else {
            return false;
        };
        match remaining.get_mut(&(d.code, d.message.as_str(), s, e)) {
            Some(n) if *n > 0 => {
                *n -= 1;
                true
            }
            _ => false,
        }
    })
}
