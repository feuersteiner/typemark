//! Completion of Typemark's own syntax in property blocks. Every context
//! comes from the core's tree and queries; nothing here reads the source
//! text's syntax.
//!
//! | Position | Offered |
//! | --- | --- |
//! | The name of a property line (after `@`) | Property names the section's role accepts and it does not use yet: `author` for the document role; the declared fields of the governing schema for items and rows (not `title` and `desc`, which come from the heading and body); the structural names `items`, `table`, `layout`, `list` except in rows, without `items` and `table` at depth 6, without `table` next to `items`, `layout` or `list` and without those next to `table` (SCH-6, SCH-7, TBL-1); and the schema property named by a valid `@items` when it is missing |
//! | The value of `@layout` | `row`, `column`, `grid(x, y)` (LAY-1) |
//! | The value of `@list` | `check`, `radio` (LST-1) |
//! | The value of a field declared `boolean` | `true`, `false` (FLD-3) |
//! | The first identifier in a schema declaration's parentheses | The field types; only `text` for `title` and `markdown` for `desc` (SCH-3, SCH-4) |
//! | A later identifier in the parentheses | The rules that apply to the field type and are not listed yet (section 9); none for `desc` |
//! | The start of a schema declaration | `title(text)` when the schema has no `title`, `desc(markdown)` and `desc?(markdown)` when it has no `desc` |
//!
//! Schema contexts are the value of `@table` and of a collection's schema
//! property. Nothing is offered anywhere else, including at property-shaped
//! lines outside a property block (PROP-1) and in rows' structural values.

use std::collections::HashSet;

use typemark::{
    schema_outline, FieldType, Property, Range, Role, Rule, SchemaSlot, SectionContext, Value,
};

use crate::document::Document;

/// The kind of a completion item (`CompletionItemKind`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Property = 10,
    Value = 12,
    Keyword = 14,
    Snippet = 15,
    TypeParameter = 25,
}

/// A completion item: replace `range` of the source text with `text`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Item {
    pub(crate) label: String,
    pub(crate) kind: Kind,
    pub(crate) detail: String,
    pub(crate) range: Range,
    pub(crate) text: String,
    /// `text` is a snippet with tab stops.
    pub(crate) snippet: bool,
}

/// The completions at a source offset.
pub(crate) fn complete(document: &Document, offset: usize, snippets: bool) -> Vec<Item> {
    let parsed = &document.parsed;
    let path = parsed.document.sections_at(offset);
    let Some(context) = path.last() else {
        return Vec::new();
    };
    let Some(property) = context
        .section
        .properties
        .iter()
        .find(|p| p.range.start < offset && offset <= p.range.end)
    else {
        return Vec::new();
    };
    let name = property.name_range();
    if offset <= name.end {
        return property_names(context, property);
    }
    let Some(colon) = property.colon() else {
        return Vec::new();
    };
    Values {
        source: &parsed.source,
        context,
        property,
        colon,
        offset,
        snippets,
    }
    .items()
}

fn item(label: &str, kind: Kind, detail: &str, range: Range, text: String) -> Item {
    Item {
        label: label.to_string(),
        kind,
        detail: detail.to_string(),
        range,
        text,
        snippet: false,
    }
}

fn property_names(context: &SectionContext<'_>, property: &Property) -> Vec<Item> {
    let section = context.section;
    let used: HashSet<&str> = section
        .properties
        .iter()
        .filter(|p| !std::ptr::eq(*p, property))
        .map(|p| p.name.as_str())
        .collect();
    let mut names: Vec<(String, String)> = Vec::new();
    match context.role {
        Role::Document => {
            for name in typemark::DOCUMENT_PROPERTIES {
                names.push((name.to_string(), "document property".to_string()));
            }
        }
        Role::Item | Role::Row => {
            for decl in context.schema.iter().flat_map(|s| &s.fields) {
                if decl.name == "title" || decl.name == "desc" {
                    continue;
                }
                let optional = if decl.optional { ", optional" } else { "" };
                let detail = format!("field ({}{optional})", decl.field_type.as_str());
                names.push((decl.name.clone(), detail));
            }
        }
        Role::Plain => {}
    }
    if context.role != Role::Row {
        let has = |n: &str| used.contains(n);
        let with_table = ["items", "layout", "list"].iter().any(|&n| has(n));
        for name in typemark::STRUCTURAL_PROPERTIES {
            let allowed = match name {
                "items" => section.depth < 6 && !has("table"),
                "table" => section.depth < 6 && !with_table,
                _ => !has("table"),
            };
            if allowed {
                names.push((name.to_string(), "structural property".to_string()));
            }
        }
        if let Some(schema) = section.schema_property() {
            names.push((schema.to_string(), "schema of the collection".to_string()));
        }
    }
    let range = property.name_range();
    let mut seen = HashSet::new();
    names
        .into_iter()
        .filter(|(name, _)| !used.contains(name.as_str()) && seen.insert(name.clone()))
        .map(|(name, detail)| {
            let text = if property.colon().is_some() {
                name.clone()
            } else {
                format!("{name}: ")
            };
            item(&name, Kind::Property, &detail, range, text)
        })
        .collect()
}

/// Completion in a property's value.
struct Values<'a> {
    source: &'a str,
    context: &'a SectionContext<'a>,
    property: &'a Property,
    colon: usize,
    offset: usize,
    snippets: bool,
}

impl Values<'_> {
    fn items(&self) -> Vec<Item> {
        let section = self.context.section;
        let role = self.context.role;
        let name = self.property.name.as_str();
        let schema_property =
            (name == "table" && section.depth < 6) || section.schema_property() == Some(name);
        if role != Role::Row && schema_property {
            return self.schema();
        }
        let choices: Vec<(&str, &str)> = match name {
            "layout" if role != Role::Row => {
                vec![("row", "row"), ("column", "column"), ("grid(x, y)", "grid")]
            }
            "list" if role != Role::Row => vec![("check", "check"), ("radio", "radio")],
            _ => {
                let boolean = self
                    .context
                    .schema
                    .and_then(|s| s.fields.iter().find(|d| d.name == name))
                    .is_some_and(|d| d.field_type == FieldType::Boolean);
                if !matches!(role, Role::Item | Role::Row) || !boolean {
                    return Vec::new();
                }
                vec![("true", "true"), ("false", "false")]
            }
        };
        let Some((range, prefix)) = self.value_range() else {
            return Vec::new();
        };
        let detail = match name {
            "layout" => "layout",
            "list" => "list mode",
            _ => "boolean",
        };
        choices
            .into_iter()
            .map(|(label, value)| {
                let (text, snippet) = match value {
                    "grid" if self.snippets => ("grid(${1:2}, ${2:2})".to_string(), true),
                    "grid" => ("grid(2, 2)".to_string(), false),
                    v => (v.to_string(), false),
                };
                Item {
                    snippet,
                    ..item(label, Kind::Value, detail, range, format!("{prefix}{text}"))
                }
            })
            .collect()
    }

    /// The range a whole value replaces, and the text to put before it: the
    /// value at the position, or the rest of the line when the value is
    /// empty, with a space when the position is right after the colon.
    fn value_range(&self) -> Option<(Range, &'static str)> {
        let value = self.property.value.range();
        let empty = matches!(&self.property.value, Value::Invalid { raw, .. } if raw.is_empty());
        if empty {
            let prefix = if self.offset == self.colon + 1 {
                " "
            } else {
                ""
            };
            return Some((Range::new(self.offset, self.property.range.end), prefix));
        }
        (value.start <= self.offset && self.offset <= value.end).then_some((value, ""))
    }

    fn schema(&self) -> Vec<Item> {
        let after = self.colon + 1;
        let text = &self.source[after..self.property.range.end];
        let outline = schema_outline(text);
        let Some(slot) = outline.slot(self.offset - after) else {
            return Vec::new();
        };
        let shift = |r: Range| Range::new(r.start + after, r.end + after);
        match slot {
            SchemaSlot::FieldType { declaration, range } => {
                let decl = &outline.declarations[declaration];
                let name = outline.name(decl);
                // No type helps a declaration whose name is already an
                // error (SCH-2, SCH-3): no name, a reserved name, a name
                // declared earlier, or an optional `title`.
                let earlier = outline.declarations[..declaration]
                    .iter()
                    .any(|d| outline.name(d) == name);
                if name.is_empty()
                    || typemark::RESERVED_FIELD_NAMES.contains(&name)
                    || earlier
                    || (name == "title" && decl.optional.is_some())
                {
                    return Vec::new();
                }
                let types: Vec<FieldType> = match name {
                    "title" => vec![FieldType::Text],
                    "desc" => vec![FieldType::Markdown],
                    _ => FieldType::ALL.to_vec(),
                };
                // Identifiers after the position become this declaration's
                // rules: each must be a known rule, listed once, that applies
                // to the type.
                let mut rules = Vec::new();
                for r in decl.identifiers.iter().filter(|r| r.start > range.end) {
                    match Rule::from_name(outline.text(*r)) {
                        Some(rule) if !rules.contains(&rule) => rules.push(rule),
                        _ => return Vec::new(),
                    }
                }
                types
                    .into_iter()
                    .filter(|t| rules.iter().all(|r| r.applies_to(*t)))
                    .map(|t| {
                        let name = t.as_str();
                        item(
                            name,
                            Kind::TypeParameter,
                            "field type",
                            shift(range),
                            name.to_string(),
                        )
                    })
                    .collect()
            }
            SchemaSlot::Rule { declaration, range } => {
                let decl = &outline.declarations[declaration];
                let Some(field_type) = outline.field_type(decl) else {
                    return Vec::new();
                };
                if outline.name(decl) == "desc" {
                    return Vec::new();
                }
                // The identifiers after the field type.
                let listed: Vec<Rule> = decl
                    .identifiers
                    .get(1..)
                    .unwrap_or_default()
                    .iter()
                    .filter(|r| **r != range)
                    .filter_map(|r| Rule::from_name(&text[r.start..r.end]))
                    .collect();
                Rule::ALL
                    .into_iter()
                    .filter(|r| r.applies_to(field_type) && !listed.contains(r))
                    .map(|r| {
                        let name = r.as_str();
                        item(name, Kind::Keyword, "rule", shift(range), name.to_string())
                    })
                    .collect()
            }
            SchemaSlot::Declaration { range } => {
                let declared: Vec<&str> = outline
                    .declarations
                    .iter()
                    .filter(|d| d.name != range)
                    .map(|d| outline.name(d))
                    .collect();
                let prefix = if range.start == 0 { " " } else { "" };
                let mut offered = Vec::new();
                if !declared.contains(&"title") {
                    offered.push("title(text)");
                }
                if !declared.contains(&"desc") {
                    offered.push("desc(markdown)");
                    offered.push("desc?(markdown)");
                }
                offered
                    .into_iter()
                    .map(|d| {
                        item(
                            d,
                            Kind::Snippet,
                            "field declaration",
                            shift(range),
                            format!("{prefix}{d}"),
                        )
                    })
                    .collect()
            }
        }
    }
}

#[cfg(test)]
mod tests;
