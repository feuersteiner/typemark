//! The typed Typemark tree (spec section 15).
//!
//! Every node records its source [`Range`]. The JSON serialization of this
//! tree ([`crate::Parsed::to_json`]) is the contract between tools; the Rust
//! types mirror it one to one, with numbers as Rust integers where the JSON
//! has decimal strings.

/// A half-open range of UTF-8 byte offsets into the source text (spec 15.2).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Range {
    /// Offset of the first byte.
    pub start: usize,
    /// Offset just after the last byte.
    pub end: usize,
}

impl Range {
    /// Creates a range.
    pub fn new(start: usize, end: usize) -> Range {
        Range { start, end }
    }
}

/// The root of the tree.
#[derive(Clone, Debug, PartialEq)]
pub struct Document {
    /// The whole source text.
    pub range: Range,
    /// Frontmatter, top-level blocks before the first section, and top-level sections.
    pub children: Vec<Node>,
}

/// A child of the document or of a section.
#[derive(Clone, Debug, PartialEq)]
pub enum Node {
    /// A section (SEC-1).
    Section(Section),
    /// Rejected frontmatter (DOC-2); only ever a child of the document.
    Frontmatter(Frontmatter),
    /// A block.
    Block(Block),
}

impl Node {
    /// The node's range.
    pub fn range(&self) -> Range {
        match self {
            Node::Section(s) => s.range,
            Node::Frontmatter(f) => f.range,
            Node::Block(b) => b.range(),
        }
    }
}

/// Rejected frontmatter (DOC-2).
#[derive(Clone, Debug, PartialEq)]
pub struct Frontmatter {
    /// From offset 0 to the end of the closing fence line.
    pub range: Range,
    /// The lines between the fences, each followed by LF.
    pub value: String,
}

/// A section started by a top-level heading (SEC-1).
#[derive(Clone, Debug, PartialEq)]
pub struct Section {
    /// From the heading to the end of the section's last content.
    pub range: Range,
    /// The heading level, 1 to 6.
    pub depth: u8,
    /// The title text of the heading (SEC-2).
    pub title: String,
    /// The section's heading.
    pub heading: Heading,
    /// The property block, in source order.
    pub properties: Vec<Property>,
    /// The supplied fields of an item or row (SCH-5); `None` for other sections.
    pub fields: Option<Vec<Field>>,
    /// Body blocks, then child sections.
    pub children: Vec<Node>,
}

/// A property line (PROP-3).
#[derive(Clone, Debug, PartialEq)]
pub struct Property {
    /// The whole line, excluding its line ending.
    pub range: Range,
    /// The property name.
    pub name: String,
    /// The interpreted value.
    pub value: Value,
}

/// A supplied field of an item or table row (SCH-5).
#[derive(Clone, Debug, PartialEq)]
pub struct Field {
    /// The field's source: the heading, the description paragraph, or the property.
    pub range: Range,
    /// The field name.
    pub name: String,
    /// The typed value.
    pub value: Value,
}

/// The value of a property or field.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    /// A literal text value.
    Text {
        /// The value's characters.
        range: Range,
        /// The value, uninterpreted.
        value: String,
    },
    /// An inline Markdown value.
    Markdown {
        /// The value's characters.
        range: Range,
        /// The parsed inline content.
        children: Vec<Inline>,
    },
    /// An exact decimal number.
    Number {
        /// The value's characters.
        range: Range,
        /// The number exactly as written.
        value: String,
    },
    /// A boolean.
    Boolean {
        /// The value's characters.
        range: Range,
        /// The value.
        value: bool,
    },
    /// A link value (FLD-4).
    Link(Link),
    /// An image value (FLD-5).
    Image(Image),
    /// The type name of a valid `@items`.
    TypeName {
        /// The value's characters.
        range: Range,
        /// The type name.
        value: String,
    },
    /// A valid schema (SCH-2).
    Schema(Schema),
    /// A valid layout (LAY-1).
    Layout(Layout),
    /// A valid list mode (LST-1).
    ListMode {
        /// The value's characters.
        range: Range,
        /// The mode.
        value: ListMode,
    },
    /// A value that failed its syntax or type.
    Invalid {
        /// The value's characters.
        range: Range,
        /// The value as written.
        raw: String,
    },
}

impl Value {
    /// The value's range.
    pub fn range(&self) -> Range {
        match self {
            Value::Text { range, .. }
            | Value::Markdown { range, .. }
            | Value::Number { range, .. }
            | Value::Boolean { range, .. }
            | Value::TypeName { range, .. }
            | Value::ListMode { range, .. }
            | Value::Invalid { range, .. } => *range,
            Value::Link(l) => l.range,
            Value::Image(i) => i.range,
            Value::Schema(s) => s.range,
            Value::Layout(l) => l.range,
        }
    }
}

/// The field declarations of a valid schema (SCH-2).
#[derive(Clone, Debug, PartialEq)]
pub struct Schema {
    /// The schema value's characters.
    pub range: Range,
    /// The declarations in order: field order and table column order.
    pub fields: Vec<FieldDeclaration>,
}

/// One field declaration of a schema (SCH-2).
#[derive(Clone, Debug, PartialEq)]
pub struct FieldDeclaration {
    /// The declaration's characters.
    pub range: Range,
    /// The field name.
    pub name: String,
    /// Whether the field is optional (written with `?`).
    pub optional: bool,
    /// The field type.
    pub field_type: FieldType,
    /// The rules, in order.
    pub rules: Vec<Rule>,
}

/// A field type (section 8).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FieldType {
    /// `text`
    Text,
    /// `markdown`
    Markdown,
    /// `number`
    Number,
    /// `boolean`
    Boolean,
    /// `link`
    Link,
    /// `image`
    Image,
}

impl FieldType {
    /// Every field type.
    pub const ALL: [FieldType; 6] = [
        FieldType::Text,
        FieldType::Markdown,
        FieldType::Number,
        FieldType::Boolean,
        FieldType::Link,
        FieldType::Image,
    ];

    /// The name as written in a schema.
    pub fn as_str(self) -> &'static str {
        match self {
            FieldType::Text => "text",
            FieldType::Markdown => "markdown",
            FieldType::Number => "number",
            FieldType::Boolean => "boolean",
            FieldType::Link => "link",
            FieldType::Image => "image",
        }
    }

    /// Parses a field type name.
    pub fn from_name(name: &str) -> Option<FieldType> {
        FieldType::ALL.into_iter().find(|t| t.as_str() == name)
    }
}

/// A rule (section 9).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Rule {
    /// `kebab`
    Kebab,
    /// `unique`
    Unique,
    /// `alt`
    Alt,
    /// `width`
    Width,
    /// `height`
    Height,
}

impl Rule {
    /// Every rule.
    pub const ALL: [Rule; 5] = [
        Rule::Kebab,
        Rule::Unique,
        Rule::Alt,
        Rule::Width,
        Rule::Height,
    ];

    /// The name as written in a schema.
    pub fn as_str(self) -> &'static str {
        match self {
            Rule::Kebab => "kebab",
            Rule::Unique => "unique",
            Rule::Alt => "alt",
            Rule::Width => "width",
            Rule::Height => "height",
        }
    }

    /// Parses a rule name.
    pub fn from_name(name: &str) -> Option<Rule> {
        Rule::ALL.into_iter().find(|r| r.as_str() == name)
    }

    /// Whether the rule applies to a field type (the table of section 9).
    pub fn applies_to(self, field_type: FieldType) -> bool {
        match self {
            Rule::Kebab => field_type == FieldType::Text,
            Rule::Unique => field_type != FieldType::Markdown,
            Rule::Alt | Rule::Width | Rule::Height => field_type == FieldType::Image,
        }
    }
}

/// A valid layout (LAY-1).
#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    /// The value's characters.
    pub range: Range,
    /// The arrangement.
    pub mode: LayoutMode,
}

/// A layout arrangement (LAY-1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayoutMode {
    /// `row`
    Row,
    /// `column`
    Column,
    /// `grid(columns, rows)`, with the dimensions as written (positive decimals).
    Grid {
        /// Number of columns.
        columns: String,
        /// Number of rows.
        rows: String,
    },
}

/// A list mode (LST-1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ListMode {
    /// `check`: independent task states.
    Check,
    /// `radio`: at most one checked item per list.
    Radio,
}

impl ListMode {
    /// The mode as written.
    pub fn as_str(self) -> &'static str {
        match self {
            ListMode::Check => "check",
            ListMode::Radio => "radio",
        }
    }
}

/// A block.
#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    /// A paragraph.
    Paragraph(Paragraph),
    /// A heading inside a block quote or list item, or the heading of a section.
    Heading(Heading),
    /// A thematic break.
    ThematicBreak {
        /// The break's line.
        range: Range,
    },
    /// A block quote.
    BlockQuote {
        /// The block quote's lines.
        range: Range,
        /// The quoted blocks.
        children: Vec<Block>,
    },
    /// A list.
    List(List),
    /// A fenced or indented code block.
    CodeBlock {
        /// The block's lines.
        range: Range,
        /// The decoded info string of a fenced block, or `None`.
        info: Option<String>,
        /// The content, each line followed by LF.
        value: String,
    },
    /// A rejected HTML block (MD-1).
    HtmlBlock {
        /// The block's lines.
        range: Range,
        /// The literal lines, joined with LF.
        value: String,
    },
    /// A link reference definition (MD-8).
    Definition {
        /// From `[` to the end of the definition's last line.
        range: Range,
        /// The label as written, without brackets.
        label: String,
        /// The decoded destination.
        destination: String,
        /// The decoded title, or `None` when absent or empty.
        title: Option<String>,
    },
}

impl Block {
    /// The block's range.
    pub fn range(&self) -> Range {
        match self {
            Block::Paragraph(p) => p.range,
            Block::Heading(h) => h.range,
            Block::List(l) => l.range,
            Block::ThematicBreak { range }
            | Block::BlockQuote { range, .. }
            | Block::CodeBlock { range, .. }
            | Block::HtmlBlock { range, .. }
            | Block::Definition { range, .. } => *range,
        }
    }
}

/// A paragraph.
#[derive(Clone, Debug, PartialEq)]
pub struct Paragraph {
    /// The paragraph's lines.
    pub range: Range,
    /// The inline content.
    pub children: Vec<Inline>,
}

/// An ATX or setext heading.
#[derive(Clone, Debug, PartialEq)]
pub struct Heading {
    /// The heading's lines.
    pub range: Range,
    /// The level, 1 to 6.
    pub depth: u8,
    /// The inline content.
    pub children: Vec<Inline>,
}

/// A bullet or ordered list (MD-11, LST-1).
#[derive(Clone, Debug, PartialEq)]
pub struct List {
    /// The list's lines.
    pub range: Range,
    /// Whether the list is ordered.
    pub ordered: bool,
    /// The start number of an ordered list, as a decimal without leading zeros.
    pub start: Option<String>,
    /// Whether the list is tight.
    pub tight: bool,
    /// The mode of the owning section, if any (LST-1).
    pub mode: Option<ListMode>,
    /// The items; never empty.
    pub items: Vec<ListItem>,
}

/// A list item.
#[derive(Clone, Debug, PartialEq)]
pub struct ListItem {
    /// The item's lines.
    pub range: Range,
    /// The task state of a task item (LST-2), otherwise `None`.
    pub checked: Option<bool>,
    /// The item's blocks.
    pub children: Vec<Block>,
}

/// An inline node.
#[derive(Clone, Debug, PartialEq)]
pub enum Inline {
    /// Text, never empty.
    Text {
        /// The characters that produced the value.
        range: Range,
        /// The decoded text.
        value: String,
    },
    /// A soft line break.
    SoftBreak {
        /// Trailing spaces and the line ending.
        range: Range,
    },
    /// A hard line break.
    HardBreak {
        /// The backslash or trailing spaces, and the line ending.
        range: Range,
    },
    /// A code span.
    Code {
        /// The span including its backticks.
        range: Range,
        /// The normalised content.
        value: String,
    },
    /// Emphasis.
    Italic {
        /// From the first used delimiter to the last.
        range: Range,
        /// The emphasised content.
        children: Vec<Inline>,
    },
    /// Strong emphasis.
    Bold {
        /// From the first used delimiter to the last.
        range: Range,
        /// The emphasised content.
        children: Vec<Inline>,
    },
    /// Underline (MD-14).
    Underline {
        /// From the first used delimiter to the last.
        range: Range,
        /// The underlined content.
        children: Vec<Inline>,
    },
    /// A link or autolink.
    Link(Link),
    /// An image.
    Image(Image),
    /// Rejected inline HTML (MD-1).
    HtmlInline {
        /// The tag.
        range: Range,
        /// The tag as written.
        value: String,
    },
}

impl Inline {
    /// The node's range.
    pub fn range(&self) -> Range {
        match self {
            Inline::Text { range, .. }
            | Inline::SoftBreak { range }
            | Inline::HardBreak { range }
            | Inline::Code { range, .. }
            | Inline::Italic { range, .. }
            | Inline::Bold { range, .. }
            | Inline::Underline { range, .. }
            | Inline::HtmlInline { range, .. } => *range,
            Inline::Link(l) => l.range,
            Inline::Image(i) => i.range,
        }
    }
}

/// A link or autolink (MD-15).
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    /// The link's characters.
    pub range: Range,
    /// The decoded destination.
    pub destination: String,
    /// The decoded title, or `None` when absent or empty.
    pub title: Option<String>,
    /// The link text.
    pub children: Vec<Inline>,
}

/// An image (MD-16, FLD-5). A CommonMark image title is parsed and
/// discarded, so an image has exactly `src`, `alt`, `width` and `height`.
#[derive(Clone, Debug, PartialEq)]
pub struct Image {
    /// The image's characters; for an image value, the whole value.
    pub range: Range,
    /// The decoded source.
    pub src: String,
    /// The plain text of the description, or `None` when empty.
    pub alt: Option<String>,
    /// The width of an image value, as written; otherwise `None`.
    pub width: Option<String>,
    /// The height of an image value, as written; otherwise `None`.
    pub height: Option<String>,
}
