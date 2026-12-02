//! Diagnostics (spec section 16 and `spec/diagnostics.json`).

use crate::tree::Range;

/// The severity of a diagnostic.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Severity {
    /// The document is invalid.
    Error,
    /// The document is valid, but a check could not be completed.
    Warning,
}

impl Severity {
    /// The severity as serialised: `error` or `warning`.
    pub fn as_str(self) -> &'static str {
        match self {
            Severity::Error => "error",
            Severity::Warning => "warning",
        }
    }
}

macro_rules! codes {
    ($($variant:ident => $code:literal, $severity:ident, $message:literal;)*) => {
        /// A diagnostic code of `spec/diagnostics.json`.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub enum Code {
            $(
                #[doc = concat!("`", $code, "`: ", $message)]
                $variant,
            )*
        }

        impl Code {
            /// Every code, in the order of `spec/diagnostics.json`.
            pub const ALL: &'static [Code] = &[$(Code::$variant),*];

            /// The code as serialised, such as `missing-title`.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Code::$variant => $code,)*
                }
            }

            /// The code's severity.
            pub fn severity(self) -> Severity {
                match self {
                    $(Code::$variant => Severity::$severity,)*
                }
            }

            /// The message, with `{name}` where the code takes a field or rule name.
            pub fn message_template(self) -> &'static str {
                match self {
                    $(Code::$variant => $message,)*
                }
            }

            /// Parses a serialised code.
            pub fn from_name(name: &str) -> Option<Code> {
                Code::ALL.iter().copied().find(|c| c.as_str() == name)
            }
        }
    };
}

codes! {
    UnsupportedEncoding => "unsupported-encoding", Error, "The source is not UTF-8: it starts with a UTF-16 or UTF-32 byte order mark.";
    InvalidUtf8 => "invalid-utf8", Error, "Invalid UTF-8 byte sequence.";
    MissingTitle => "missing-title", Error, "The document has no level-one heading.";
    ContentBeforeTitle => "content-before-title", Error, "Content appears before the document title; the first line must start the level-one heading.";
    Frontmatter => "frontmatter", Error, "Frontmatter is not supported; put metadata in the title's property block.";
    DuplicateTitle => "duplicate-title", Error, "A document has exactly one level-one heading.";
    UnknownDocumentProperty => "unknown-document-property", Error, "Unknown document property; the title accepts `@author` and structural declarations only.";
    HeadingLevelSkipped => "heading-level-skipped", Error, "Heading level skips a level.";
    EmptyHeading => "empty-heading", Error, "Section heading has no text.";
    MisplacedProperty => "misplaced-property", Error, "Property line outside a property block; properties go directly beneath a heading. Write `\\@` for a literal `@`.";
    BlankLineRequired => "blank-line-required", Error, "A blank line is required after a property block.";
    InvalidProperty => "invalid-property", Error, "Invalid property line; expected `@name: value`.";
    DuplicateProperty => "duplicate-property", Error, "Duplicate property.";
    ReservedProperty => "reserved-property", Error, "Reserved property name.";
    InvalidTypeName => "invalid-type-name", Error, "Invalid collection type name.";
    MissingSchema => "missing-schema", Error, "Collection type has no schema property.";
    InvalidSchema => "invalid-schema", Error, "Invalid schema; expected field declarations such as `name(type rule)`.";
    UnknownFieldType => "unknown-field-type", Error, "Unknown field type.";
    UnknownRule => "unknown-rule", Error, "Unknown rule.";
    DuplicateField => "duplicate-field", Error, "Duplicate field declaration.";
    DuplicateRule => "duplicate-rule", Error, "Duplicate rule.";
    InvalidFieldName => "invalid-field-name", Error, "Reserved field name.";
    MissingTitleField => "missing-title-field", Error, "Schema must declare `title(text)`.";
    InvalidTitleField => "invalid-title-field", Error, "The `title` field must be declared as required `text`.";
    InvalidDescField => "invalid-desc-field", Error, "The `desc` field must be declared as `desc(markdown)` or `desc?(markdown)`.";
    RuleTypeMismatch => "rule-type-mismatch", Error, "Rule does not apply to this field type.";
    UndeclaredField => "undeclared-field", Error, "Property is not a declared field.";
    MissingField => "missing-field", Error, "Required field `{name}` is missing.";
    DeclarationAtDepthSix => "declaration-at-depth-six", Error, "Level-six sections cannot declare collections or tables.";
    ConflictingDeclarations => "conflicting-declarations", Error, "Declaration conflicts with `@table` on the same section.";
    InvalidMarkdownValue => "invalid-markdown-value", Error, "Markdown value contains no text.";
    InvalidNumberValue => "invalid-number-value", Error, "Invalid number.";
    InvalidBooleanValue => "invalid-boolean-value", Error, "Invalid boolean; expected `true` or `false`.";
    InvalidLinkValue => "invalid-link-value", Error, "Invalid link value; expected exactly one link with text.";
    InvalidImageValue => "invalid-image-value", Error, "Invalid image value; expected `![alt](src)` with optional `width(N)` and `height(N)`.";
    NotKebabCase => "not-kebab-case", Error, "Value is not kebab-case.";
    DuplicateValue => "duplicate-value", Error, "Value must be unique among sibling items.";
    ImageAttributeRequired => "image-attribute-required", Error, "Image is missing required `{name}`.";
    InvalidLayout => "invalid-layout", Error, "Invalid layout; expected `row`, `column`, or `grid(x, y)`.";
    GridOverflow => "grid-overflow", Error, "More child sections than grid positions.";
    TableRowContent => "table-row-content", Error, "Table rows contain only declared cells and an optional description paragraph.";
    InvalidListMode => "invalid-list-mode", Error, "Invalid list mode; expected `check` or `radio`.";
    ListWithoutLists => "list-without-lists", Error, "List mode declared on a section that has no list.";
    MissingTaskState => "missing-task-state", Error, "List item needs a `[ ]` or `[x]` state.";
    MultipleRadioSelections => "multiple-radio-selections", Error, "Only one item in a radio list can be selected.";
    UnsupportedScheme => "unsupported-scheme", Error, "Unsupported URL scheme.";
    InvalidUrl => "invalid-url", Error, "Malformed URL.";
    InvalidRelativePath => "invalid-relative-path", Error, "Invalid relative path.";
    ReferenceOutsideRoot => "reference-outside-root", Error, "Relative reference leaves the root directory.";
    ReferenceNotFound => "reference-not-found", Error, "Referenced file does not exist.";
    ReferenceCheckIncomplete => "reference-check-incomplete", Warning, "Relative references were not checked because no file system is available.";
    RawHtml => "raw-html", Error, "Raw HTML is not supported.";
    PipeTable => "pipe-table", Error, "Pipe tables are not supported; use an `@table` section.";
}

/// A diagnostic: a rule violation or an incomplete check, with its range.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Diagnostic {
    /// The code.
    pub code: Code,
    /// The code's severity.
    pub severity: Severity,
    /// The message, with the field or rule name filled in.
    pub message: String,
    /// The range the rule states.
    pub range: Range,
    /// Related ranges: the first occurrence for duplicates, otherwise empty.
    pub related: Vec<Range>,
    /// The field or rule name the message names, for `missing-field` and
    /// `image-attribute-required`.
    pub argument: Option<String>,
}

impl Diagnostic {
    pub(crate) fn new(code: Code, range: Range) -> Diagnostic {
        Diagnostic {
            code,
            severity: code.severity(),
            message: code.message_template().to_string(),
            range,
            related: Vec::new(),
            argument: None,
        }
    }

    pub(crate) fn related(mut self, range: Range) -> Diagnostic {
        self.related.push(range);
        self
    }

    pub(crate) fn argument(mut self, name: &str) -> Diagnostic {
        self.message = self.code.message_template().replace("{name}", name);
        self.argument = Some(name.to_string());
        self
    }
}

/// Sorts diagnostics as section 16 requires: by start, end, code, then message.
pub(crate) fn sort(diagnostics: &mut [Diagnostic]) {
    diagnostics.sort_by(|a, b| {
        (
            a.range.start,
            a.range.end,
            a.code.as_str(),
            a.message.as_bytes(),
        )
            .cmp(&(
                b.range.start,
                b.range.end,
                b.code.as_str(),
                b.message.as_bytes(),
            ))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The codes, severities and messages agree with `spec/diagnostics.json`.
    #[test]
    fn matches_spec() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../spec/diagnostics.json");
        let json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let codes = json["codes"].as_array().unwrap();
        assert_eq!(codes.len(), Code::ALL.len());
        for (c, code) in codes.iter().zip(Code::ALL) {
            assert_eq!(c["code"], code.as_str());
            assert_eq!(c["severity"], code.severity().as_str());
            assert_eq!(c["message"], code.message_template());
        }
    }
}
