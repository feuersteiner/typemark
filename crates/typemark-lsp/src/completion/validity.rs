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
    // Line diagnostics of these classes never depend on references.
    typemark::parse(text.as_bytes(), &Options::default())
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

/// Whether the item is valid in its position (see the module docs).
/// `line` is the range of the property line the completion was asked on.
pub(crate) fn valid(document: &Document, line: Range, item: &Item) -> bool {
    let before = on_line(&document.parsed.diagnostics, line);
    let map = SourceMap::new(&document.text);
    let start = map.text_offset(item.range.start);
    let end = map.text_offset(item.range.end);
    let mut text = document.text.clone();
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
