//! Queries for editor tools such as the language server: which sections
//! contain an offset and what role each has (spec 6.1), where a property
//! line's name and colon are (PROP-3), and how far a schema value that is
//! still being typed follows the `schema` production (SCH-2).
//!
//! Everything here reads the tree and the source text the parser produced;
//! nothing changes parsing, validation, or the JSON and HTML output.

use crate::chars::is_space_or_tab;
use crate::grammar;
use crate::tree::{Document, FieldType, Node, Property, Range, Rule, Schema, Section, Value};

/// The structural property names (spec 6.2), in the order the spec lists them.
pub const STRUCTURAL_PROPERTIES: [&str; 4] = ["items", "layout", "table", "list"];

/// The reserved property names (PROP-5).
pub const RESERVED_PROPERTIES: [&str; 3] = ["title", "desc", "version"];

/// The names a schema field cannot have (SCH-2, `invalid-field-name`).
pub const RESERVED_FIELD_NAMES: [&str; 5] = ["items", "layout", "table", "list", "version"];

/// The data properties the document role accepts (DOC-4).
pub const DOCUMENT_PROPERTIES: [&str; 1] = ["author"];

/// How a section's properties are read (spec 6.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Role {
    /// A top-level section of depth 1 (DOC-4).
    Document,
    /// A direct child section of a section with a valid collection (SCH-1).
    Item,
    /// A direct child section of a section with a valid table (TBL-1).
    Row,
    /// Any other section.
    Plain,
}

/// A section together with its role, as the analysis assigned it.
#[derive(Clone, Copy, Debug)]
pub struct SectionContext<'a> {
    /// The section.
    pub section: &'a Section,
    /// Its role.
    pub role: Role,
    /// For an item or a row, the schema of its parent's collection or table,
    /// which declares its fields; otherwise `None`.
    pub schema: Option<&'a Schema>,
}

impl Document {
    /// The sections whose range contains `offset`, outermost first. A
    /// section contains the offsets from its start through its end, so the
    /// end of a section's last line belongs to it.
    pub fn sections_at(&self, offset: usize) -> Vec<SectionContext<'_>> {
        let mut path = Vec::new();
        let mut children = &self.children;
        let mut parent: Option<&Section> = None;
        loop {
            let found = children.iter().find_map(|c| match c {
                Node::Section(s) if s.range.start <= offset && offset <= s.range.end => Some(s),
                _ => None,
            });
            let Some(section) = found else { break };
            let (role, schema) = match parent {
                None if section.depth == 1 => (Role::Document, None),
                None => (Role::Plain, None),
                Some(p) => match (p.table(), p.collection()) {
                    (Some(t), _) => (Role::Row, Some(t)),
                    (None, Some(c)) => (Role::Item, Some(c)),
                    (None, None) => (Role::Plain, None),
                },
            };
            path.push(SectionContext {
                section,
                role,
                schema,
            });
            parent = Some(section);
            children = &section.children;
        }
        path
    }
}

impl Section {
    /// The name of the collection's schema property: the type name of a
    /// valid `@items` (SCH-1), whether or not its schema is valid.
    pub fn schema_property(&self) -> Option<&str> {
        self.properties.iter().find_map(|p| match &p.value {
            Value::TypeName { value, .. } if p.name == "items" => Some(value.as_str()),
            _ => None,
        })
    }

    /// The schema of a valid collection (SCH-1), whose items are this
    /// section's direct child sections.
    pub fn collection(&self) -> Option<&Schema> {
        let name = self.schema_property()?;
        self.properties.iter().find_map(|p| match &p.value {
            Value::Schema(s) if p.name == name => Some(s),
            _ => None,
        })
    }

    /// The schema of a valid table (TBL-1), whose rows are this section's
    /// direct child sections.
    pub fn table(&self) -> Option<&Schema> {
        self.properties.iter().find_map(|p| match &p.value {
            Value::Schema(s) if p.name == "table" => Some(s),
            _ => None,
        })
    }
}

impl Property {
    /// The range of the name: the text between `@` and the first `:`, or the
    /// rest of the line when there is no `:` (PROP-3). Empty for a lone `@`.
    pub fn name_range(&self) -> Range {
        let start = self.range.start + 1;
        Range::new(start, start + self.name.len())
    }

    /// The offset of the colon that ends the name, if the line has one.
    pub fn colon(&self) -> Option<usize> {
        let end = self.name_range().end;
        (end < self.range.end).then_some(end)
    }
}

/// One `field-decl` of a schema value, read as far as it goes. Offsets are
/// relative to the text given to [`schema_outline`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeclarationOutline {
    /// From the start of the name to the end of what was read.
    pub range: Range,
    /// The field name; empty when the declaration does not start with one.
    pub name: Range,
    /// The offset of `?`, for an optional field.
    pub optional: Option<usize>,
    /// The offset of `(`.
    pub open: Option<usize>,
    /// The identifiers in the parentheses: the field type, then the rules.
    pub identifiers: Vec<Range>,
    /// The offset of `)`.
    pub close: Option<usize>,
}

/// A schema value read as far as it follows the `schema` production, for
/// text that is still being typed. Unlike validation, reading does not stop
/// at an unclosed declaration; it stops at the first character that cannot
/// continue the production.
#[derive(Clone, Debug)]
pub struct SchemaOutline<'a> {
    text: &'a str,
    /// The declarations read, in order.
    pub declarations: Vec<DeclarationOutline>,
    /// Where reading stopped: the length of the text when all of it was read.
    pub end: usize,
}

/// What a position in a schema value can hold, from [`SchemaOutline::slot`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SchemaSlot {
    /// The start of a new declaration.
    Declaration {
        /// The field name being typed, when it is all of its declaration so
        /// far; otherwise an empty range at the position.
        range: Range,
    },
    /// The field type: the first identifier in a declaration's parentheses.
    FieldType {
        /// The index of the declaration in [`SchemaOutline::declarations`].
        declaration: usize,
        /// The identifier at the position, or an empty range there.
        range: Range,
    },
    /// A rule: an identifier after the field type.
    Rule {
        /// The index of the declaration in [`SchemaOutline::declarations`].
        declaration: usize,
        /// The identifier at the position, or an empty range there.
        range: Range,
    },
}

/// Reads `text`, a schema value or the text after a schema property's
/// colon, as far as it follows `schema` (SCH-2). Whitespace before the first
/// declaration and after the last is skipped.
pub fn schema_outline(text: &str) -> SchemaOutline<'_> {
    let b = text.as_bytes();
    let spaces = |i: usize| b[i..].iter().take_while(|&&c| is_space_or_tab(c)).count();
    let mut declarations = Vec::new();
    let mut i = spaces(0);
    while i < b.len() {
        if !declarations.is_empty() {
            // Declarations are separated by whitespace (`1*WSP`).
            let sp = spaces(i);
            if sp == 0 {
                break;
            }
            i += sp;
            if i == b.len() {
                break;
            }
        }
        let start = i;
        let n = grammar::property_name_len(&b[i..]);
        let name = Range::new(i, i + n);
        i += n;
        let optional = (b.get(i) == Some(&b'?')).then(|| {
            i += 1;
            i - 1
        });
        let mut open = None;
        let mut close = None;
        let mut identifiers = Vec::new();
        if b.get(i) == Some(&b'(') {
            open = Some(i);
            i += 1;
            loop {
                let n = grammar::property_name_len(&b[i..]);
                if n > 0 {
                    identifiers.push(Range::new(i, i + n));
                    i += n;
                }
                match b.get(i) {
                    Some(b')') => {
                        close = Some(i);
                        i += 1;
                        break;
                    }
                    // Identifiers are separated by whitespace; a space right
                    // after `(` is not allowed, but reading continues there
                    // so that the position after it still has a slot.
                    Some(&c) if is_space_or_tab(c) && (n > 0 || identifiers.is_empty()) => {
                        i += spaces(i);
                    }
                    _ => break,
                }
            }
        }
        if i == start {
            break;
        }
        declarations.push(DeclarationOutline {
            range: Range::new(start, i),
            name,
            optional,
            open,
            identifiers,
            close,
        });
        if close.is_none() {
            break;
        }
    }
    SchemaOutline {
        text,
        declarations,
        end: i,
    }
}

impl SchemaOutline<'_> {
    /// What the position `offset` (relative to the outlined text) can hold:
    /// a field type or rule in a declaration's parentheses, or a new
    /// declaration where one can start. `None` anywhere else, including
    /// inside a field name and after the point where reading stopped.
    pub fn slot(&self, offset: usize) -> Option<SchemaSlot> {
        let b = self.text.as_bytes();
        if offset > self.end || offset > b.len() {
            return None;
        }
        for (index, d) in self.declarations.iter().enumerate() {
            let Some(open) = d.open else { continue };
            let inside = offset > open && d.close.map_or(offset <= d.range.end, |c| offset <= c);
            if !inside {
                continue;
            }
            let range = d
                .identifiers
                .iter()
                .find(|r| r.start <= offset && offset <= r.end)
                .copied()
                .unwrap_or(Range::new(offset, offset));
            // An identifier here must follow `(` directly (the field type)
            // or follow whitespace after another identifier (a rule), and be
            // followed by `)`, the end, or whitespace and another identifier
            // (or the end): `field-decl` allows no whitespace after `(` or
            // before `)`.
            let spaces = b[..range.start]
                .iter()
                .rev()
                .take_while(|&&c| is_space_or_tab(c))
                .count();
            let is_type = spaces == 0 && range.start == open + 1;
            let is_rule = spaces > 0
                && range.start - spaces > open + 1
                && d.identifiers.iter().any(|r| r.end == range.start - spaces);
            let after = &b[range.end..];
            let gap = after.iter().take_while(|&&c| is_space_or_tab(c)).count();
            let follows = match after.get(gap) {
                None => true,
                Some(b')') => gap == 0,
                Some(&c) => gap > 0 && c.is_ascii_lowercase(),
            };
            if !follows {
                return None;
            }
            return if is_type {
                Some(SchemaSlot::FieldType {
                    declaration: index,
                    range,
                })
            } else if is_rule {
                Some(SchemaSlot::Rule {
                    declaration: index,
                    range,
                })
            } else {
                None
            };
        }
        // A field name being typed, with nothing after it yet.
        if let Some(d) = self.declarations.iter().find(|d| {
            d.open.is_none()
                && d.optional.is_none()
                && d.name.start < d.name.end
                && d.name.start <= offset
                && offset <= d.name.end
        }) {
            return Some(SchemaSlot::Declaration { range: d.name });
        }
        // A new declaration starts where nothing has been read yet, after
        // whitespace (or at the very start) and before whitespace or the end.
        let after_space = offset == 0 || is_space_or_tab(b[offset - 1]);
        let before_space = offset == b.len() || is_space_or_tab(b[offset]);
        let in_declaration = self
            .declarations
            .iter()
            .any(|d| d.range.start < offset && offset < d.range.end);
        (after_space && before_space && !in_declaration).then_some(SchemaSlot::Declaration {
            range: Range::new(offset, offset),
        })
    }

    /// The outlined text of a range, such as an identifier.
    pub fn text(&self, range: Range) -> &str {
        &self.text[range.start..range.end]
    }

    /// The field name of a declaration, as written.
    pub fn name(&self, declaration: &DeclarationOutline) -> &str {
        &self.text[declaration.name.start..declaration.name.end]
    }

    /// The field type of a declaration, if it names a known one.
    pub fn field_type(&self, declaration: &DeclarationOutline) -> Option<FieldType> {
        let r = declaration.identifiers.first()?;
        FieldType::from_name(&self.text[r.start..r.end])
    }

    /// The known rules a declaration already lists after its field type.
    pub fn rules(&self, declaration: &DeclarationOutline) -> Vec<Rule> {
        declaration
            .identifiers
            .get(1..)
            .unwrap_or_default()
            .iter()
            .filter_map(|r| Rule::from_name(&self.text[r.start..r.end]))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(text: &str, offset: usize) -> Option<SchemaSlot> {
        schema_outline(text).slot(offset)
    }

    #[test]
    fn outlines_complete_and_partial_schemas() {
        let o = schema_outline("title(text kebab) n?(number)");
        assert_eq!(o.end, 28);
        assert_eq!(o.declarations.len(), 2);
        let d = &o.declarations[1];
        assert_eq!(d.name, Range::new(18, 19));
        assert_eq!(d.optional, Some(19));
        assert_eq!((d.open, d.close), (Some(20), Some(27)));
        assert_eq!(d.identifiers, vec![Range::new(21, 27)]);
        assert_eq!(o.field_type(d), Some(FieldType::Number));

        let o = schema_outline(" title(text ");
        assert_eq!(o.declarations.len(), 1);
        assert_eq!(o.declarations[0].close, None);
        assert_eq!(o.end, 12);

        let o = schema_outline("title(text)x(");
        assert_eq!(o.declarations.len(), 1);
        assert_eq!(o.end, 11);
    }

    #[test]
    fn finds_slots() {
        // `title(|` and `title(te|`
        assert_eq!(
            slot("title(", 6),
            Some(SchemaSlot::FieldType {
                declaration: 0,
                range: Range::new(6, 6)
            })
        );
        assert_eq!(
            slot("title(te", 8),
            Some(SchemaSlot::FieldType {
                declaration: 0,
                range: Range::new(6, 8)
            })
        );
        // `title(text |` and `title(text ke|)`
        assert_eq!(
            slot("title(text ", 11),
            Some(SchemaSlot::Rule {
                declaration: 0,
                range: Range::new(11, 11)
            })
        );
        assert_eq!(
            slot("title(text ke)", 13),
            Some(SchemaSlot::Rule {
                declaration: 0,
                range: Range::new(11, 13)
            })
        );
        // After a closed declaration and a space, or in an empty value.
        assert_eq!(
            slot("title(text) ", 12),
            Some(SchemaSlot::Declaration {
                range: Range::new(12, 12)
            })
        );
        assert_eq!(
            slot("", 0),
            Some(SchemaSlot::Declaration {
                range: Range::new(0, 0)
            })
        );
        // A name typed so far, before any `(`.
        assert_eq!(
            slot("title(text) sl", 14),
            Some(SchemaSlot::Declaration {
                range: Range::new(12, 14)
            })
        );
        // No identifier can go after whitespace that follows `(`, or before
        // whitespace that precedes `)`.
        assert_eq!(slot("title( )", 6), None);
        assert_eq!(slot("title( )", 7), None);
        assert_eq!(slot("title(text )", 10), None);
        assert_eq!(slot("title(text kebab )", 16), None);
        // A rule fits between that whitespace and `)`.
        assert_eq!(
            slot("title(text )", 11),
            Some(SchemaSlot::Rule {
                declaration: 0,
                range: Range::new(11, 11)
            })
        );
        // Before identifiers that become rules, the field type still fits.
        assert_eq!(
            slot("title( kebab)", 6),
            Some(SchemaSlot::FieldType {
                declaration: 0,
                range: Range::new(6, 6)
            })
        );
        // Not in a declared name, not right after `)`, not past where
        // reading stopped.
        assert_eq!(slot("title(text)", 2), None);
        assert_eq!(slot("title(text)", 11), None);
        assert_eq!(slot("title(text)!! a(", 16), None);
    }
}
