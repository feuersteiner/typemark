//! Whether a completion item is valid in its position: the one definition
//! that the server applies to every item it offers, and that the crate's
//! README states.
//!
//! An item is valid in its position when inserting it does not make the
//! property line it goes into show a diagnostic of the item's class that the
//! line did not show before. The line is judged after inserting the item
//! and finishing what the item leaves unfinished:
//!
//! - a property name on a line with no value yet is judged with the value
//!   `x`; a name is judged with the value already written otherwise;
//! - a field type or rule in a declaration that has no `)` yet is judged
//!   with `)` closing it at the end of the line.
//!
//! The classes are the codes an insertion of that kind can cause on its own
//! line ([`NAME`], [`VALUE`], [`SCHEMA`]). A diagnostic that the line already
//! had but hid behind a syntax error, and that the insertion lets show, counts
//! as shown: such an item is not offered.

use std::collections::HashMap;

use typemark::{schema_outline, Code, Diagnostic, Options, Parsed, Property, Range};

use super::{Item, Kind};
use crate::document::Document;
use crate::position::SourceMap;

/// Codes that mean a property name is wrong where it is.
pub(crate) const NAME: &[Code] = &[
    Code::InvalidProperty,
    Code::DuplicateProperty,
    Code::ReservedProperty,
    Code::UnknownDocumentProperty,
    Code::UndeclaredField,
    Code::TableRowContent,
    Code::DeclarationAtDepthSix,
    Code::ConflictingDeclarations,
];

/// Codes that mean a value is wrong for its property, besides [`NAME`].
pub(crate) const VALUE: &[Code] = &[
    Code::InvalidLayout,
    Code::InvalidListMode,
    Code::InvalidBooleanValue,
];

/// Codes that mean a schema declaration is wrong, besides [`NAME`].
pub(crate) const SCHEMA: &[Code] = &[
    Code::InvalidSchema,
    Code::UnknownFieldType,
    Code::UnknownRule,
    Code::DuplicateRule,
    Code::RuleTypeMismatch,
    Code::DuplicateField,
    Code::InvalidFieldName,
    Code::InvalidTitleField,
    Code::InvalidDescField,
];

/// Whether a code is in the class of an item of this kind: [`NAME`] for
/// property names, [`NAME`] and [`VALUE`] for values, [`NAME`] and
/// [`SCHEMA`] for field types, rules and declarations.
pub(crate) fn in_class(kind: Kind, code: Code) -> bool {
    NAME.contains(&code)
        || match kind {
            Kind::Property => false,
            Kind::Value => VALUE.contains(&code),
            Kind::TypeParameter | Kind::Keyword | Kind::Snippet => SCHEMA.contains(&code),
        }
}

/// The property whose line contains a source offset.
fn property_at(parsed: &Parsed, offset: usize) -> Option<&Property> {
    let path = parsed.document.sections_at(offset);
    path.last()?
        .section
        .properties
        .iter()
        .find(|p| p.range.start <= offset && offset <= p.range.end)
}

/// How many diagnostics of each code lie within a line.
fn on_line(diagnostics: &[Diagnostic], line: Range) -> HashMap<Code, usize> {
    let mut out = HashMap::new();
    for d in diagnostics {
        if line.start <= d.range.start && d.range.end <= line.end {
            *out.entry(d.code).or_default() += 1;
        }
    }
    out
}

fn parse(text: &str) -> Parsed {
    #[cfg(test)]
    PARSED.with(|n| n.set(n.get() + text.len()));
    // Line diagnostics of these classes never depend on references.
    typemark::parse(text.as_bytes(), &Options::default())
}

#[cfg(test)]
thread_local! {
    /// Bytes parsed by validity checks, to test what a request costs.
    pub(crate) static PARSED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The edit that finishes what an item left unfinished on the line of
/// `property`, at source offset `at`, in source coordinates.
fn finish(parsed: &Parsed, property: &Property, at: usize, kind: Kind) -> Option<(Range, String)> {
    let colon = property.colon()?;
    let after = &parsed.source[colon + 1..property.range.end];
    match kind {
        Kind::Property => {
            let empty = after.bytes().all(|c| c == b' ' || c == b'\t');
            let x = if after.is_empty() { " x" } else { "x" };
            empty.then(|| {
                (
                    Range::new(property.range.end, property.range.end),
                    x.to_string(),
                )
            })
        }
        Kind::TypeParameter | Kind::Keyword => {
            let outline = schema_outline(after);
            let relative = at.checked_sub(colon + 1)?;
            let open = outline.declarations.iter().any(|d| {
                d.open.is_some()
                    && d.close.is_none()
                    && d.range.start <= relative
                    && relative <= d.range.end
            });
            let kept = after.trim_end_matches([' ', '\t']).len();
            open.then(|| {
                (
                    Range::new(colon + 1 + kept, property.range.end),
                    ")".to_string(),
                )
            })
        }
        Kind::Value | Kind::Snippet => None,
    }
}

/// The part of a document that decides the diagnostics of a property line
/// in the classes above: the heading and property block of the line's
/// section and of each section that contains it, in order, joined by line
/// endings. A section's role, governing schema and depth, and every property
/// of its block, are the same in the excerpt as in the document, so its
/// property lines have the same diagnostics of these classes; checking an
/// item on the excerpt costs time in its size, not the document's.
pub(crate) struct Excerpt {
    text: String,
    /// Where the line's section starts, in the document's text.
    from: usize,
    /// Where it starts in the excerpt.
    to: usize,
    /// The diagnostics of the excerpt as it is.
    before: Parsed,
}

impl Excerpt {
    /// The excerpt for the property line at a source offset of the
    /// document, if there is one.
    pub(crate) fn new(document: &Document, offset: usize) -> Option<Excerpt> {
        let map = SourceMap::new(&document.text);
        let path = document.parsed.document.sections_at(offset);
        let mut text = String::new();
        let mut from = 0;
        let mut to = 0;
        for (i, context) in path.iter().enumerate() {
            let section = context.section;
            let end = section
                .properties
                .last()
                .map_or(section.heading.range.end, |p| p.range.end);
            let start = map.text_offset(section.heading.range.start);
            if i + 1 == path.len() {
                from = start;
                to = text.len();
            }
            text.push_str(&document.text[start..map.text_offset(end)]);
            text.push('\n');
        }
        let before = parse(&text);
        (!path.is_empty()).then_some(Excerpt {
            text,
            from,
            to,
            before,
        })
    }

    /// The excerpt's text offset of a document text offset in the section.
    fn offset(&self, text_offset: usize) -> usize {
        text_offset - self.from + self.to
    }
}

/// Whether the item is valid in its position (see the module docs), judged
/// on the excerpt of its line.
pub(crate) fn valid(document: &Document, excerpt: &Excerpt, item: &Item) -> bool {
    let map = SourceMap::new(&document.text);
    let start = excerpt.offset(map.text_offset(item.range.start));
    let end = excerpt.offset(map.text_offset(item.range.end));
    let before_map = SourceMap::new(&excerpt.text);
    let Some(line) = property_at(&excerpt.before, before_map.source_offset(start)) else {
        return false;
    };
    let before = on_line(&excerpt.before.diagnostics, line.range);
    let mut text = excerpt.text.clone();
    text.replace_range(start..end, &item.plain);

    let mut parsed = parse(&text);
    let mut map = SourceMap::new(&text);
    let at = map.source_offset(start);
    let Some(property) = property_at(&parsed, at) else {
        return false;
    };
    if let Some((range, suffix)) = finish(&parsed, property, at, item.kind) {
        let (s, e) = (map.text_offset(range.start), map.text_offset(range.end));
        text.replace_range(s..e, &suffix);
        parsed = parse(&text);
        map = SourceMap::new(&text);
    }
    let at = map.source_offset(start);
    let Some(property) = property_at(&parsed, at) else {
        return false;
    };
    on_line(&parsed.diagnostics, property.range)
        .into_iter()
        .all(|(code, n)| !in_class(item.kind, code) || n <= before.get(&code).copied().unwrap_or(0))
}
