# Typemark specification

**Version 1.0.0-draft.** This is the normative specification of Typemark. Every ruling that depends on an undecided row of the Markdown feature audit is marked `provisional` in [Appendix A](#appendix-a-decisions); rules that depend on one cite its row ID in square brackets, for example [P1].

## 1. Introduction

Typemark is a superset of a CommonMark subset. A Typemark document is Markdown as [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) defines it, without raw HTML, frontmatter, or pipe tables, plus section properties, typed collections and tables, field types and rules, list modes, layout, underline, and validated references. Source files use the `.tmd` extension.

### 1.1 Normative files

| File | Content |
| --- | --- |
| `spec/typemark.md` | This document |
| `spec/grammar.abnf` | Grammar of the source text and of all Typemark-specific syntax, in ABNF (RFC 5234 with RFC 7405) |
| `spec/grammar-tests.json` | Strings that each production must match or reject |
| `spec/tree.schema.json` | JSON Schema (draft 2020-12) of the JSON output |
| `spec/diagnostics.json` | Every diagnostic code with its severity and message |
| `spec/rules.json` | Every rule ID with its kind, diagnostic codes, construct (for definitions), and the decisions it depends on |
| `tests/conformance/` | Conformance fixtures and their index (section 18) |

These files must agree; `spec/check` verifies most of the agreement mechanically. Where they still disagree, this document prevails and the disagreement is a bug.

### 1.2 Conventions

MUST, MUST NOT, SHOULD, and MAY are used as in RFC 2119 and RFC 8174 when capitalised.

Rules have stable IDs of the form `AREA-N`, such as `PROP-3`. An ID is never reused for a different rule. There are two kinds:

- A **rule** is a requirement that a document can violate. It names at least one diagnostic code.
- A **definition** fixes behaviour that no document can violate, such as how a construct parses. It names no diagnostic code, and it names a **construct** that its fixtures must contain (18.2).

Every ID, of either kind, has at least one valid and at least one invalid fixture. For a definition, an invalid fixture is a document that is invalid for some other reason and contains the definition's construct, so that it pins how the construct parses, where its ranges fall, and which diagnostics appear next to it or inside it (18.2).

Whitespace means U+0020 SPACE and U+0009 TAB. A **blank line** is a line that is empty or contains only whitespace.

Productions of `spec/grammar.abnf` are written in `monospace`, for example `property-line`. "Matches a production" means the whole string matches unless the production is marked as a prefix.

### 1.3 Conformance

A conforming implementation takes a source file as bytes, the file's path, and a root directory (REF-3). It produces the JSON output of section 15 with the diagnostics of section 16 and, when there are no errors, the HTML of section 17. For every conformance fixture, its JSON output and HTML output MUST equal the fixture's expected files byte for byte.

### 1.4 Versions

This specification has a version of its own, stated at the top of this document after **Version**, independent of the versions of the tools that implement it. A version is `MAJOR.MINOR.PATCH`, three decimal numbers without leading zeros, optionally followed by `-` and a pre-release label of letters, digits, `.` and `-`, such as `1.0.0-draft`. The normative files of 1.1, including the conformance fixtures, have the version of this document.

Compared with the version before it:

- **MAJOR** increases when a document that was valid becomes invalid or gets a different JSON output or HTML, or when a node type, member, diagnostic code, or rule ID is removed or changes meaning.
- **MINOR** increases when every document that was valid stays valid with the same JSON output and HTML, but other outputs change: for example a construct that was an error becomes valid, or an invalid document gets a new or different diagnostic.
- **PATCH** increases when the output of no document changes: corrected wording or examples, or new fixtures for behaviour that was already specified.

A version with a pre-release label comes before the same version without one, and may still change in any way. A published version is tagged `spec-vVERSION` in the repository, and its fixtures are the ones at that tag. An implementation states the version of this specification that it implements (1.3).

## 2. Source text

### ENC-1. Source text is UTF-8

[P3, UND-6]

The input is a byte sequence. After byte order mark handling (ENC-2), it is decoded as UTF-8 with the UTF-8 decoder of the WHATWG Encoding Standard in replacement mode. Each decoder error inserts one U+FFFD and produces an `invalid-utf8` diagnostic whose range is that inserted U+FFFD. Then every U+0000 is replaced by U+FFFD, without a diagnostic, as CommonMark §2.3 requires.

The resulting sequence of characters is the **source text**. Every position in this specification, in the tree, and in diagnostics is a UTF-8 byte offset into the source text. For a well-formed file without a byte order mark or U+0000, the source text is the file's bytes.

### ENC-2. Byte order marks

[UND-6]

If the input starts with the bytes EF BB BF, those three bytes are removed before decoding. They are not part of the source text and produce no diagnostic.

If the input starts with FE FF (UTF-16 big-endian), FF FE (UTF-16 little-endian, which also covers the UTF-32 little-endian mark FF FE 00 00), or 00 00 FE FF (UTF-32 big-endian), the document is not processed: the source text is empty, the document has no children, and the only diagnostic is `unsupported-encoding` with range 0–0.

A U+FEFF anywhere else is an ordinary character.

### ENC-3. Line endings

[P1] Definition.

A **line ending** is LF, CR, or CRLF; a CR immediately followed by LF is always one CRLF line ending. A file may mix them. The source text is split into **lines** at line endings; a line does not include its line ending. A line ending at the very end of the source text does not start an extra empty line, and an empty source text has no lines.

Ranges count line endings as written, so a CRLF is two bytes. In every string value of the tree that can span lines (code block and HTML block content, frontmatter, `html-inline` values, link and definition titles, and definition labels; see 15.3), each line ending is represented as one LF.

### ENC-4. Tabs

[P2] Definition.

In Markdown block structure, a tab behaves as CommonMark §2.2 specifies, with tab stops every four columns. In Typemark's own syntax a tab is whitespace like a space wherever whitespace separates tokens: between the colon of a property line and its value (PROP-3), and between field declarations and between the identifiers inside a declaration in a schema (SCH-2). A tab inside a property value is part of the value, and tabs at the end of a property line are trimmed. The layout value `grid(x, y)` has a fixed form with exactly one space after the comma (LAY-1).

## 3. Processing model

A document is processed in this order. Each step sees the results of the steps before it.

1. Decode the input into the source text (ENC-1, ENC-2) and split it into lines (ENC-3).
2. Detect frontmatter on the first lines (DOC-2).
3. Parse the block structure with the CommonMark 0.31.2 algorithm (its appendix "A parsing strategy"), with property lines taken out of the line stream as described in 3.1. Block parsing also collects every link reference definition.
4. Build sections from top-level headings (SEC-1). This needs only heading levels.
5. Parse each section's property lines (PROP-3 to PROP-5) and structural declarations (6.2: SCH-1 to SCH-7, LAY-1, LST-1), which fixes every section's role and every list's mode. None of this needs inline content.
6. In lists owned by `check` and `radio` sections, recognise task markers and remove them from paragraph content (LST-2).
7. Parse inline content with the CommonMark algorithm plus underline (MD-14), resolving reference links against every link reference definition in the document. This covers headings, paragraphs (after step 6), and `markdown`, `link`, and `image` field values.
8. Finish the analysis that needs inline content, visiting a section before its child sections: titles (SEC-2), data properties and field values (section 8), item and row fields (SCH-3 to SCH-5, TBL-1), rules (section 9), grid capacity (LAY-2), and radio selection (LST-3).
9. Check references (section 13), raw HTML (MD-1), and pipe tables (MD-2).
10. Sort the diagnostics (section 16), serialise the JSON output (section 15), and produce HTML if there is no error (section 17).

The diagnostics of a document do not depend on the order in which an implementation actually performs these steps, as long as the result equals this order.

Processing never stops early: every input produces a tree and a complete list of diagnostics, except for the case in ENC-2.

### 3.1 Property lines in the block parser

A **top-level heading** is an ATX or setext heading whose parent in the CommonMark block tree is the document, not a block quote or list item.

After the last line of a top-level heading (the ATX heading line, or the underline of a setext heading), every following line whose first character is `@` is a **property line**, up to but excluding the first line whose first character is not `@`, or the end of the source text. Property lines are not passed to the CommonMark block parser: they do not continue, close, or open any block, and they cannot be lazy continuation lines. Because the heading has just closed, no block other than the document is open while they are read. The line after them is processed normally, after the check of PROP-2.

The property lines that follow one heading form its **property block**. A property block is never indented, never inside a container, and never preceded by a blank line.

### 3.2 Inline content

Paragraphs and headings have inline content as CommonMark defines it. Two Typemark contexts are parsed as inline content too: values of `markdown`, `link`, and `image` fields (section 8). Such a value is a single line, and its inline nodes have ranges inside that line.

## 4. Documents

### DOC-1. The title starts the document

[L1, L3, L11, DEP-5, UND-4]

The **title** is the first top-level section of depth 1 (SEC-1). A document MUST have a title; otherwise there is a `missing-title` diagnostic with range 0–0, and no `content-before-title`.

Let **content start** be offset 0, or, when there is frontmatter (DOC-2), the offset just after the line ending of the frontmatter's closing line. The line on which the title's heading starts MUST start at content start. Otherwise there is a `content-before-title` diagnostic whose range runs from content start to the start of that line.

So blank lines, paragraphs, definitions, a lone `---`, or any other block before the title are errors, while up to three spaces of indentation before the title's `#` are allowed (MD-4).

### DOC-2. No frontmatter

[L1, X2, DEP-5]

If the first line matches `frontmatter-fence`, and a later line also matches `frontmatter-fence` and starts with the same three characters, then the lines from the first line through the first such later line are **frontmatter**. The frontmatter becomes a `frontmatter` node, the first child of the document, whose value is the lines between the two fences, each followed by LF. It produces a `frontmatter` diagnostic with the node's range. Block parsing starts on the line after the closing fence.

If no closing line exists, there is no frontmatter: the first line is ordinary Markdown, so a lone `---` is a thematic break and DOC-1 reports `content-before-title`. Thematic breaks after the title are ordinary (MD-3).

### DOC-3. One title

[C3]

Every top-level section of depth 1 after the title produces a `duplicate-title` diagnostic whose range is its heading and whose related range is the title's heading. It stays a top-level section, and headings after it nest under it.

### DOC-4. Document properties

Every top-level section of depth 1 has the **document role** (section 6.1). In the document role, the only allowed data property is `author`, whose value is literal text. Structural declarations (section 6.2) are also allowed. Every other live data property produces an `unknown-document-property` diagnostic with the property's range, and its value is a `text-value`.

## 5. Sections

### SEC-1. Sections and heading levels

[L2, L3, C3]

Every top-level heading starts a **section** whose depth is the heading's level: the number of `#` characters for an ATX heading, 1 for a setext heading underlined with `=`, and 2 for one underlined with `-`.

Sections are built from the top-level blocks in document order with a stack of open sections, initially empty:

- For a top-level heading of depth *d*, pop every section of depth *d* or greater. The new section's parent is the section now on top, or the document if the stack is empty. Append the new section to its parent's children, then push it.
- For any other top-level block, append it to the children of the section on top, or to the document's children if the stack is empty.

So a section's children are its body blocks followed by its child sections. Headings inside block quotes and list items are `heading` blocks: they create no section and have no property block.

A section whose parent is a section of depth *p* MUST have a depth of at most *p* + 1. Otherwise its heading produces a `heading-level-skipped` diagnostic. Sections whose parent is the document are not checked.

### SEC-2. Section headings have text

[L2]

The **title text** of a list of inline nodes is the concatenation, in order, of: the value of each `text` and `code` node; one space for each `soft-break` and `hard-break`; the title text of the children of each `italic`, `bold`, `underline`, and `link` node; and nothing for `image` and `html-inline` nodes. Leading and trailing whitespace is then removed. Inline content **yields text** when its title text is not empty.

A section's `title` is the title text of its heading. It MUST NOT be empty; otherwise its heading produces an `empty-heading` diagnostic. SEC-1 and SEC-2 are independent, so an empty heading that also skips a level produces both diagnostics. Thus `## **Alpha**` and `## [Alpha](https://example.com)` both have the title `Alpha`, and `## ![Logo](logo.png)` is an error.

## 6. Properties

### PROP-1. Property block placement

[P4, L3, L4]

Properties belong to the section whose heading their property block follows (3.1), in source order. They never apply to paragraphs, lists, or child sections, and child sections never inherit them.

Every other line of the source text whose start matches `property-prefix` produces a `misplaced-property` diagnostic whose range is the whole line, excluding its line ending. Lines of frontmatter, lines that belong to a fenced or indented code block (including fence lines), and lines of HTML blocks are exempt. The line remains whatever CommonMark makes of it, usually paragraph text. A line-initial `\@` is a CommonMark backslash escape, so it is a literal `@` and is not property-shaped. A line starting with `@` that does not match `property-prefix`, such as `@alice thanks`, is ordinary text.

### PROP-2. Blank line after a property block

[L2, L11]

If a line follows a property block, that line MUST be blank or match `atx-heading-line`. Otherwise it produces a `blank-line-required` diagnostic whose range is the whole line, and parsing continues as though a blank line preceded it: because no block is open after a property block, the line starts new blocks normally.

A heading without properties may be followed directly by a paragraph, as in CommonMark.

### PROP-3. Property line syntax

[P2, UND-6]

A property line MUST match `property-line`. Then its **name** is the text between `@` and `:`, and its **value** is the text after the colon and the whitespace (spaces and tabs) that follows it, with trailing whitespace removed. The value's range covers exactly those characters. The property node's range is the whole line from `@` to the end of the line, excluding the line ending but including trailing whitespace.

Otherwise the line produces an `invalid-property` diagnostic with the line's range. The property node keeps, as its name, the text between `@` and the first `:` (or the rest of the line if there is no `:`), and its value is an `invalid-value` whose `raw` is the text after the first `:` with leading and trailing whitespace removed, or empty if there is no `:`. The `invalid-value` range covers `raw`, or is the empty range at the end of the line when `raw` is empty. An invalid property line takes no further part in processing.

A property value is one line: it has no quoting, escaping, continuation, or comment syntax.

### PROP-4. No duplicate properties

Among the syntactically valid properties of a section, each property whose name equals the name of an earlier one produces a `duplicate-property` diagnostic whose range is the later property and whose related range is the first. The later property takes no further part in processing, and its value is a `text-value`.

### PROP-5. Reserved property names

The names `title`, `desc`, and `version` are reserved. A property with a reserved name that is not a duplicate produces a `reserved-property` diagnostic. It takes no further part in processing, and its value is a `text-value`. An item's title and description come from its heading and its body (SCH-3, SCH-4).

### 6.1 Roles

The properties that remain after PROP-3 to PROP-5 are **live**. How they are read depends on the section's role:

| Role | Sections |
| --- | --- |
| document | Top-level sections of depth 1 (DOC-4) |
| item | Direct child sections of a section with a valid collection (SCH-1) |
| row | Direct child sections of a section with a valid table (TBL-1) |
| plain | All other sections |

### 6.2 Structural declarations

The names `items`, `layout`, `table`, and `list` are **structural**. So is the **schema property** of a collection: the property whose name is the value of the section's `@items`. A section's live structural properties are processed in this order: `table` (TBL-1, SCH-6), `items` and its schema property (SCH-1, SCH-6, SCH-7), `layout` (LAY-1, SCH-7), `list` (LST-1, SCH-7). In the row role every structural property is an error instead (TBL-1).

A structural property that is **ignored** by a rule takes no further part in processing and has a `text-value`.

### 6.3 Data properties

Every other live property is a **data property**. Its value is:

- in the document role, a `text-value` (DOC-4);
- in the plain role, a `text-value`;
- in the item and row roles, the typed value of the declared field with the same name (section 8), or a `text-value` with an `undeclared-field` diagnostic when no field of that name is declared (SCH-5).

A `text-value` holds the property value exactly: Markdown, backslash escapes, and character references are not interpreted.

## 7. Collections and schemas

### SCH-1. Collection declarations

`@items: T` makes the section a **collection** of items of type `T`, and `@T` is its schema property. For a live `items` property:

1. In the row role, it is an error under TBL-1.
2. On a section of depth 6, it is an error under SCH-6.
3. If the section has a live `table` property, it is an error under SCH-7.
4. Otherwise its value MUST match `type-name` and MUST NOT be `items`, `layout`, `table`, `list`, `title`, `desc`, or `version`; in the document role it MUST NOT be `author`; in the item role it MUST NOT be the name of a field of the parent's schema. Otherwise there is an `invalid-type-name` diagnostic with the property's range, the value is an `invalid-value`, and no schema property exists: a property named after the value is processed under its own name like any other property (for example as a data property, or as a structural property if its name is structural).
5. Otherwise the value is a `type-name`. A live property named `T` MUST exist; otherwise there is a `missing-schema` diagnostic with the `items` property's range, and the section is not a collection.
6. The schema property's value is parsed as a schema (SCH-2 to SCH-4). If the schema is valid, it becomes a `schema` value and the section is a collection. Otherwise the schema property's value is an `invalid-value` and the section is not a collection, so its children have the plain role.

In cases 1 to 3 the `items` property is ignored. If its value would pass the checks of step 4 in this section's role (it matches `type-name` and is not a reserved, structural, or role-reserved name) and a live property of that name exists, that property is ignored too, without a diagnostic of its own. A value that would fail step 4 never causes another property to be ignored, so with `@items: layout` at depth 6 the `@layout` property is still processed normally, and beside `@table` an `@items: list` leaves `@list` to get its own `conflicting-declarations`.

Type names never import fields: `@items: card` and `@items: task` work the same way.

### SCH-2. Schema syntax

[P2]

A schema value MUST match `schema`. Otherwise there is an `invalid-schema` diagnostic whose range is the value, and no other schema check runs.

Each `field-decl` becomes a `field-declaration` node: its `name`, whether it is `optional` (written with `?`), its `fieldType` (the first identifier inside the parentheses), and its `rules` (the remaining identifiers, in order). Its range covers the declaration. Then, for each declaration in order:

- If `fieldType` is not a `field-type`, there is an `unknown-field-type` diagnostic whose range is the type identifier.
- For each rule identifier: if it is not a `rule-name`, `unknown-rule`; otherwise, if it already appeared in this declaration, `duplicate-rule`; otherwise, if the field type is known and the rule does not apply to it (section 9), `rule-type-mismatch`. The range is the rule identifier.
- The first applicable of: if the name is `items`, `layout`, `table`, `list`, or `version`, `invalid-field-name`; if an earlier declaration has the same name, `duplicate-field`; the checks of SCH-3 and SCH-4. The range is the declaration.

The type check, the rule checks, and the name check are independent: one declaration can produce a diagnostic from each. So `title(date)` produces both `unknown-field-type` and `invalid-title-field`, while `title(text alt)` produces only `rule-type-mismatch`, because the title check looks only at `?` and the field type. `size(number text)`, which declares two base types, reports `text` as an unknown rule. Declaration order is field order and table column order. A schema is invalid when its value has any diagnostic from SCH-2, or from the declaration checks of SCH-3 and SCH-4 (`missing-title-field`, `invalid-title-field`, `invalid-desc-field`). Diagnostics on items, such as `missing-field`, do not make the schema invalid.

### SCH-3. The title field

Every schema MUST declare a field named `title`; otherwise there is a `missing-title-field` diagnostic whose range is the schema value. It MUST be declared without `?` and with the field type `text`; otherwise its declaration produces an `invalid-title-field` diagnostic. Rules on `title` do not affect this check: `kebab` and `unique` apply to it, and any other rule is a `rule-type-mismatch` or `unknown-rule` under SCH-2.

An item's title field takes its value from the item's title text (SEC-2). The field's range is the heading; its value is a `text-value` whose range runs from the start of the heading's first inline node to the end of its last one. An item with an empty heading has no title field and no `missing-field` diagnostic for it; SEC-2 reports the heading.

### SCH-4. The desc field

[I13]

A field named `desc` MUST have the field type `markdown`, with or without `?`; otherwise its declaration produces an `invalid-desc-field` diagnostic. Rules on `desc` do not affect this check. No rule applies to `markdown`, so any known rule on `desc` is a `rule-type-mismatch` under SCH-2, and `desc?(markdown unique)` produces only that diagnostic.

An item's desc field takes its value from the item's first body block that is a paragraph and yields text. Body blocks are the item's direct children other than sections, so paragraphs inside block quotes, lists, and child sections never count, and an image-only paragraph is skipped. The field's range and its `markdown-value`'s range are the paragraph's range, and its children are the paragraph's inline children. A required `desc` without such a paragraph produces a `missing-field` diagnostic for `desc` (SCH-5).

### SCH-5. Item fields

Each item has a `fields` array listing, in schema order, the fields it supplies: the title (SCH-3), the desc (SCH-4), and every other declared field for which the item has a live data property of the same name. Such a field's range is the property's range, and its value is the property's typed value (section 8), which may be an `invalid-value`. A supplied field never also produces `missing-field`. Sections that are not items or rows have `fields` set to `null`.

Every required field, other than `title`, that the item does not supply produces a `missing-field` diagnostic whose range is the item's heading; its message names the field. A live data property whose name is not a declared field produces an `undeclared-field` diagnostic with the property's range.

An item may declare a nested collection, a table, a layout, or a list mode with its own structural properties. Parent properties never supply fields of children. Introductory content before the first item is allowed, child sections of an item are ordinary additional content, an empty collection is valid, and list entries are never items.

### SCH-6. No collections or tables at level six

A live `items` or `table` property on a section of depth 6 produces a `declaration-at-depth-six` diagnostic with the property's range, and is ignored. Its items would need depth 7.

### SCH-7. Tables exclude other structural declarations

When a section has a live `table` property that is not ignored, each of its live `items`, `layout`, and `list` properties produces a `conflicting-declarations` diagnostic with that property's range, and is ignored. A table section may itself be arranged by its parent's layout.

## 8. Field types

In this section, *V* is a data property's value and *VR* is its range. When *V* is not valid for its type, there is a diagnostic with range *VR*, and the value is an `invalid-value` with range *VR* and `raw` *V*. No rule (section 9) is checked on an `invalid-value`. An `invalid-value` holds only text, not inline nodes, so nothing inside it produces a diagnostic: no reference check (section 13) and no `raw-html` (MD-1). So `@summary: <br>` on a `markdown` field produces only `invalid-markdown-value`.

### FLD-1. text and markdown values

A `text` value is a `text-value` holding *V* literally, so `**not bold** \*` stays exactly that.

A `markdown` value is *V* parsed as inline content (3.2). It MUST yield text; otherwise there is an `invalid-markdown-value` diagnostic. The value is a `markdown-value` with range *VR* and the parsed inline nodes as children.

### FLD-2. number values

*V* MUST match `number`, an exact decimal without exponent, units, grouping, or a leading `+`; otherwise `invalid-number-value`. The value is a `number-value` holding *V* unchanged.

### FLD-3. boolean values

*V* MUST be `true` or `false`; otherwise `invalid-boolean-value`. The value is a `boolean-value` holding the JSON boolean.

### FLD-4. link values

[I12, I16]

*V* parsed as inline content MUST consist of exactly one `link` node (an inline link, a reference link [I12], or an autolink [I16]) whose children yield text, with nothing before or after it. Otherwise `invalid-link-value`. The value is that `link` node with its own range. A bare URL is text, not a link.

### FLD-5. image values

[I13, I14, I15]

*V* is parsed as inline content. It MUST consist of one `image` node that starts at the start of *V*, optionally followed by exactly one `text` node whose source characters equal its value and match a non-empty `image-dimensions`. Otherwise `invalid-image-value`. The value is that `image` node with its range widened to *VR*, its `width` and `height` set from the dimensions (decimal strings, or `null` when absent), and its `alt` as MD-16 defines it. A CommonMark image title in the value is parsed and discarded, as in MD-16 [I14].

Write an image value as `![alt](src) width(640) height(480)`, with width before height when both are present. `src` is always present; `alt`, `width`, and `height` are optional unless a rule requires them (RUL-3).

## 9. Rules

A rule validates a field value without changing it. Rules apply only to valid typed values.

| Rule | Applies to | Requirement |
| --- | --- | --- |
| `kebab` | `text` | The value matches `kebab-case` |
| `unique` | `text`, `number`, `boolean`, `link`, `image` | No two sibling items supply equal values |
| `alt` | `image` | The image has alternative text |
| `width` | `image` | The image has a width |
| `height` | `image` | The image has a height |

Declaring a rule on a type it does not apply to is a `rule-type-mismatch` (SCH-2).

### RUL-1. The kebab rule

A field with `kebab` MUST have a value that matches `kebab-case`; for the title field this is the title text. Otherwise there is a `not-kebab-case` diagnostic whose range is the value's range. It applies only to `text`.

### RUL-2. The unique rule

For a field with `unique`, the supplied valid values of the direct child sections of one collection or one table are compared by key:

| Type | Key |
| --- | --- |
| `text` | The exact string, case-sensitive and without normalisation |
| `number` | The decimal value, so `1` equals `1.00` and `-0` equals `0` |
| `boolean` | The boolean |
| `link` | The destination string; the label does not count |
| `image` | The `src` string; alternative text and dimensions do not count |

Each value whose key equals the key of an earlier sibling's value produces a `duplicate-value` diagnostic whose range is that value and whose related range is the first value with that key. Absent optional values never collide. Separate, parent, and nested collections are compared independently. `unique` does not apply to `markdown`.

### RUL-3. The alt, width and height rules

[I15]

When an item or row supplies a valid image value for a field with the rule `alt`, `width`, or `height`, that value's `alt`, `width`, or `height` respectively MUST NOT be `null`. Otherwise there is an `image-attribute-required` diagnostic whose range is the value; its message names the rule. An optional field that is not supplied produces nothing, and a required one that is not supplied produces only `missing-field` (SCH-5). These rules apply only to `image`.

## 10. Layout

`@layout` arranges a section's direct child sections in source order. Introductory content comes before the arrangement. Layout never arranges words, paragraphs, or list items, and it carries no pixels, spacing, colours, or fonts: visual design belongs to renderers. Without `@layout` the arrangement is a column, and the HTML has no wrapper element (section 17).

### LAY-1. Layout values

A live `layout` property's value MUST match `layout-value`: `row`, `column`, or `grid(x, y)` with one space after the comma and positive dimensions without leading zeros. Otherwise there is an `invalid-layout` diagnostic whose range is the value, and the value is an `invalid-value`. A valid value is a `layout` node: `mode` is `row`, `column`, or `grid`, and `columns` and `rows` are decimal strings for a grid and `null` otherwise. A grid fills columns left to right, then rows top to bottom.

### LAY-2. Grid capacity

A section with `grid(x, y)` MUST NOT have more than *x* × *y* direct child sections. Otherwise there is a `grid-overflow` diagnostic whose range is the `layout` property. Fewer children leave empty positions. Rows and columns have no limit, and a layout without children is valid.

## 11. Tables

### TBL-1. Typed tables

[X1, DEP-4]

`@table: schema` makes the section a **table** whose schema follows SCH-2 to SCH-4. A valid schema makes the `table` property's value a `schema` node; an invalid one makes it an `invalid-value`, and then the section is not a table and its children have the plain role. Its direct child sections are **rows** with the row role: their `fields` are built as for items (SCH-5), including `missing-field` and `undeclared-field`. The columns are the schema's fields in declaration order, headed by the field names. An absent optional cell is empty. Introductory content before the first row is allowed, and an empty table is valid.

A row contains only its cells:

- Each live structural property of a row (`items`, `layout`, `table`, `list`) produces a `table-row-content` diagnostic with the property's range, and is ignored.
- Each body block of a row, other than the paragraph that supplies a declared `desc`, produces a `table-row-content` diagnostic with the block's range. A row whose only body block is an image-only paragraph therefore gets `table-row-content` for that paragraph and, if `desc` is required, `missing-field` for `desc`.
- Each child section of a row produces a `table-row-content` diagnostic whose range is the child's heading. The child is still analysed, with the plain role.

`@table` is the only table syntax: pipe tables are rejected (MD-2).

## 12. Lists

### LST-1. List modes

[C6, X3, DEP-2, DEP-3]

A live `list` property's value MUST be `check` or `radio`. Otherwise there is an `invalid-list-mode` diagnostic whose range is the value, and the value is an `invalid-value`. The draft values `bullets` and `numbered` do not exist: a list is bulleted or numbered by its markers [C6].

A section with a valid list mode **owns** every list in its body blocks, including lists nested in list items and lists in block quotes, but not lists in child sections. It MUST own at least one list; otherwise there is a `list-without-lists` diagnostic whose range is the `list` property. Each owned list's `mode` is the section's mode; every other list's `mode` is `null`. A list mode never inherits into child sections.

### LST-2. Task states

[C6, C10, X3, DEP-3]

In a list owned by a `check` or `radio` section, every item MUST be a **task item**: its first child is a paragraph whose content begins with a prefix matching `task-marker` that is followed, on the same line, by at least one character that is not whitespace. So `- [ ]` and `- [ ] ` followed by text only on the next line are not task items, and neither is an empty item [C10]. The paragraph's content here is the paragraph's text as CommonMark collects it before inline parsing: its lines without container markers and leading whitespace. An item that is not a task item produces a `missing-task-state` diagnostic whose range is the list item.

For a task item, `checked` is `true` for `[x]` or `[X]` and `false` for `[ ]`. The marker and the whitespace after it are removed from the paragraph's content before inline parsing, so a definition named `x` cannot turn the marker into a link. The paragraph's range still starts at the marker's `[`.

Outside `check` and `radio` sections, task markers are not recognised: `- [ ] text` is a list item whose text starts with `[ ]`, and `checked` is `null` [X3].

### LST-3. Radio selection

[DEP-3]

In a `radio` section, each list is one sibling group, and a nested list is a separate group. A group MUST NOT have more than one checked item. Each checked item after the first in its group produces a `multiple-radio-selections` diagnostic whose range is that item and whose related range is the first checked item. A group with no checked item is valid.

## 13. References

The following destinations are checked: inline link destinations, autolink destinations (with `mailto:` prepended for email autolinks, as CommonMark does) [I16], inline image sources, link reference definition destinations [L9], and the same constructs inside `link`, `image`, and `markdown` field values. A destination is checked as CommonMark decodes it: backslash escapes and character references decoded, angle brackets removed, and no percent-encoding added.

A reference link or reference image [I12, I14] is not checked itself, because its definition is. The one exception is a reference image whose destination has a scheme other than `https`: it produces `unsupported-scheme` at the image. Every diagnostic in this section has the range of the link, image, or definition node. The contents of `text-value`s, `invalid-value`s, code spans, and code blocks are never checked.

Each destination goes through REF-1, REF-2, REF-3, and REF-4 in that order and stops at the first one that produces a diagnostic, so a destination has at most one diagnostic from this section. A destination with a scheme stops after REF-1 whether or not it is valid. So `/missing.pdf` is only `invalid-relative-path`, and `../missing.pdf` that leaves the root is only `reference-outside-root`.

### REF-1. Destination schemes

[I8, I12, I13, I14, I16, L9]

A destination that starts with a prefix matching `scheme-prefix` is classified by its scheme, compared without case:

- `https`: the destination MUST match `https-uri`; otherwise `invalid-url`.
- `mailto`, in links, autolinks, and definitions only: the destination MUST match `mailto-uri`; otherwise `invalid-url`.
- Any other scheme, including `http`, and `mailto` in an image: `unsupported-scheme`.

Remote destinations are checked for syntax only; nothing is fetched.

### REF-2. Relative paths

[I8, I10, I13, L9, UND-2]

A destination without a scheme MUST match `relative-path`. So absolute paths, network paths such as `//host/path`, empty destinations, queries, fragments, empty segments, spaces, and non-ASCII characters are rejected; write `%20` for a space. Each path segment is then percent-decoded; the decoded bytes MUST be valid UTF-8 and MUST NOT contain `/`, `\`, or U+0000. A violation of either requirement produces an `invalid-relative-path` diagnostic. So `images/site%20plan.png` names `images/site plan.png`, and a definition `[foo]: /url` is an error [UND-2].

### REF-3. Root boundary

Relative paths are resolved against a **root**: a directory given to the tool. When none is given, the root is the directory that contains the source file. A source file outside its root is a usage error of the tool, not a diagnostic.

Resolution is lexical. Start with the path segments of the source file's directory relative to the root. For each decoded segment of the destination, in order: `.` changes nothing; `..` removes the last segment, and if there is none, the reference produces a `reference-outside-root` diagnostic; any other segment is appended. A trailing `/` adds no segment. Symbolic links are not resolved for this check.

### REF-4. Referenced files exist

When a file system is available, the resolved path MUST name an existing file or directory; otherwise there is a `reference-not-found` diagnostic. Whether names compare with or without case is up to the file system.

When there is no file system or no source path, for example when parsing a string in memory, REF-3 and REF-4 are skipped. If at least one destination passed REF-2, the document then has one `reference-check-incomplete` warning with range 0–0, so that an incomplete check is never mistaken for a complete one. A fixture can declare that it runs without a file system (18.2).

## 14. Markdown

Everything this specification does not override is CommonMark 0.31.2: its block structure (§3 to §5), its inline structure (§6), and its definitions of characters, tabs, escapes, and character references (§2). Typemark's changes are: property lines (3.1, section 6), frontmatter detection (DOC-2), underline (MD-14), the rejection of raw HTML (MD-1) and pipe tables (MD-2), task markers in list modes (LST-2), and reference validation (section 13). Extensions outside CommonMark, such as strikethrough, highlight, extended autolinks, and footnotes, are not recognised: their syntax is ordinary CommonMark text [X4, X5, X6, X7]. Character classes are exactly CommonMark 0.31.2's: a **Unicode whitespace character** is a character of general category Zs, or U+0009, U+000A, U+000C, or U+000D, and a **Unicode punctuation character** is a character of general category P or S, judged on whole characters including those outside the Basic Multilingual Plane. So U+00A0 is whitespace, U+FEFF is neither whitespace nor punctuation, and an emoji such as U+1F389 is punctuation. Wherever CommonMark strips or skips "spaces or tabs" (paragraph and heading content, info strings), only U+0020 and U+0009 are removed: a U+00A0 or U+FEFF at the start or end of a paragraph or heading is content. Link label normalisation strips and collapses only spaces, tabs, and line endings.

The tree keeps every CommonMark node (section 15). An implementation SHOULD also pass the CommonMark 0.31.2 spec examples on its Markdown layer before the Typemark-specific steps, since the conformance fixtures cover only a sample of CommonMark.

### MD-1. No raw HTML

[L8, I17]

HTML blocks (CommonMark §4.6, all seven kinds, including comments) and raw inline HTML (§6.6) are recognised exactly as CommonMark recognises them, and each `html-block` and `html-inline` node in the tree produces a `raw-html` diagnostic with its node's range, wherever it sits: in a heading, a paragraph, a link, an image description, or a `markdown-value`. The tree keeps them as `html-block` and `html-inline` nodes holding the literal source. `\<` and a `<` that does not form a tag, such as in `a < b`, are text. The whitespace that CommonMark allows inside a tag (between the tag name and attributes, around `=`, and before `>` or `/>`) is only spaces, tabs, and up to one line ending; so `<span` followed by U+00A0 and `class="x">` is not a tag and stays text. In the start conditions of HTML blocks, the character after the tag name must be a space, a tab, the end of the line, `>`, or (for kinds 6 and 7) `/>` as CommonMark lists them.

Raw HTML cannot be typed, cannot carry the class contract of section 17, and would make converters pass through untrusted markup.

### MD-2. No pipe tables

[X1, DEP-4]

A paragraph has a pipe table when two consecutive lines of its content (its lines without container markers and leading whitespace) satisfy both: the first contains a `|` that is not immediately preceded by `\`, and the second matches `delimiter-row`. Such a paragraph produces one `pipe-table` diagnostic with the paragraph's range, and stays a paragraph. Use an `@table` section instead (TBL-1). A line with pipes but no delimiter row below it is ordinary text.

### MD-3. Thematic breaks

[L1, DEP-5] Definition.

Thematic breaks are CommonMark §4.1 and become `thematic-break` nodes. A `---` on the first line is not allowed by DOC-1, and `---` lines enclosing the first lines are frontmatter (DOC-2).

### MD-4. ATX headings

[L2, UND-4, UND-5, UND-6] Definition.

ATX headings are CommonMark §4.2: up to three spaces of indentation, one to six `#`, then at least one space or tab or the end of the line, any further whitespace, and an optional closing sequence of `#`. Leading and trailing whitespace and the closing sequence are not content. An empty heading parses, but an empty section heading is an error (SEC-2).

### MD-5. Setext headings

[L3] Definition.

Setext headings are CommonMark §4.3, including multi-line content. Top-level setext headings create sections like ATX headings (SEC-1), and a property block may follow the underline (3.1).

### MD-6. Indented code blocks

[L4] Definition.

Indented code blocks are CommonMark §4.4. Their `info` is `null`.

### MD-7. Fenced code blocks

[L5, L6, L7, UND-1] Definition.

Fenced code blocks are CommonMark §4.5, with backtick or tilde fences of any length of three or more. `info` is the whole info string with escapes and character references decoded and surrounding whitespace removed, or `null` when that is empty. A fence that is never closed runs to the end of its container or of the document, without a diagnostic [UND-1].

### MD-8. Link reference definitions and reference links

[L9, I12, I14, UND-2] Definition.

Link reference definitions (CommonMark §4.7) and full, collapsed, and shortcut reference links and images (§6.3, §6.4) are kept, with CommonMark's label matching. A definition becomes a `definition` node: `label` is the text between its brackets as written, `destination` is the decoded destination, and `title` is the decoded title, or `null` when it is absent or empty. Definitions produce no HTML. Their destinations are checked (section 13). A link label has at most 999 characters (Unicode scalar values) between its brackets; a longer one is not a label. When several definitions have the same normalised label, the first one in document order is used, whatever order a parser extracts them in (a definition can be extracted early while a later line is recognised as a setext underline). A paragraph that consists only of link reference definitions leaves no `paragraph` node, also when the line after it is a setext underline that then starts a thematic break, as in `[a]: x` followed by `---`.

### MD-9. Paragraphs and blank lines

[L10, L11, UND-4] Definition.

Paragraphs and blank lines are CommonMark §4.8 and §4.9, including up to three spaces of indentation and continuation lines.

### MD-10. Block quotes

[C1, C2, C3, C9] Definition.

Block quotes are CommonMark §5.1, including lazy continuation and any nested blocks. Headings inside a block quote are `heading` nodes, not sections.

Block nesting is limited [C3, C9]. Every block has a depth: the document has depth 0, and every other block has its parent's depth plus 1. A block quote, list, or list item never has a depth greater than 64. A block-quote start is not recognised where its block quote would have a depth greater than 64, and a list-item start is not recognised where its list item, or the new list that would contain it, would have a depth greater than 64. When a start is not recognised for this reason, the remaining kinds of block start are tried at the same position in CommonMark's order, exactly as when the start does not match; usually the rest of the line becomes paragraph text. So 64 `>` characters open 64 nested block quotes, and a 65th `>` is text in the innermost one; 32 nested `- ` items reach depth 64, and a 33rd `- ` is text.

### MD-11. Lists

[C4, C5, C6, C7, C8, C9, C10, C11, C12, UND-3] Definition.

Lists are CommonMark §5.2 and §5.3: bullet markers `-`, `*`, and `+`; ordered markers with `.` or `)` and any start number; items with several blocks; nesting by CommonMark's indentation rules; empty items; tight and loose lists; and a list interrupting a paragraph under CommonMark's conditions. A `list` node records `ordered`, `start` (the start number as a decimal string without leading zeros, or `null` for bullet lists), and `tight`.

### MD-12. Code spans

[I1] Definition.

Code spans are CommonMark §6.1. A `code` node holds the normalised content.

### MD-13. Italic and bold

[I2, I3, I4, I5, I6, I7] Definition.

Emphasis is CommonMark §6.2. Emphasis, written `*text*` or `_text_`, is an `italic` node; strong emphasis, written `**text**` or `__text__`, is a `bold` node. Nesting follows CommonMark, so `***text***` is italic containing bold, and unmatched delimiters are literal text.

Inline nesting is limited [I6]. Every inline node has a height while inline content is parsed: a node without inline children has height 1; an `italic`, `bold`, or `underline` node has height 1 plus the greatest height among the nodes it encloses; and a `link` or `image` node has height 1 plus the greatest height among its children after emphasis inside it is processed, where an image's children are its description nodes even though the tree keeps only `alt`. In "process emphasis", when a closer finds a matching opener but the greatest height among the nodes between them is 64 or more, the closer is treated as having no matching opener, and the procedure continues as it does for a closer without an opener. When a closing bracket has found a link or image match (inline or by reference) but the greatest height among the nodes after its opening bracket, before emphasis among them is processed, is 64 or more, the bracket is treated as not matching: it becomes literal `]` text and its opener is removed from the bracket stack. So 63 nested emphasis spans around a word parse, and a 64th pair of delimiters stays literal. This limit also applies to underline (MD-14) and to links and images (MD-15, MD-16).

### MD-14. Underline

[I5, DEP-1] Definition.

`++text++` is underline. `+` joins `*` and `_` as a delimiter character in CommonMark's emphasis algorithm (§6.2 and the appendix's "process emphasis" procedure), with these differences:

- A delimiter run of `+` is a potential underline delimiter only if its length is exactly 2. Runs of any other length are literal text and never enter the delimiter stack.
- A run can open if it is left-flanking and can close if it is right-flanking, as for `*`.
- A `+` closer matches the nearest `+` opener below it on the stack, with its own openers-bottom bound and without the multiple-of-3 restriction.
- A match consumes both runs entirely, and the inline nodes between them become the children of an `underline` node.

So `C++`, `1 ++ 2`, and `+++x+++` are literal text, and `++a **b**++` is underline containing bold.

### MD-15. Links and autolinks

[I8, I9, I10, I11, I16] Definition.

Links are CommonMark §6.3 and autolinks §6.5: titles, angle-bracket destinations, images inside link text, and URI and email autolinks. A `link` node holds the decoded `destination` and the decoded `title`, or `null` when the title is absent or empty. An autolink's children are one text node with the address as written. A link cannot contain another link. Destinations are checked (section 13). A destination that is not in angle brackets may nest at most 32 unescaped parentheses [I8]: if an unescaped `(` occurs while 32 unescaped `(` are already open, the text is not a link destination, so the construct is not an inline link or a definition (CommonMark §6.3 allows such a limit).

### MD-16. Images

[I13, I14, I15] Definition.

Images are CommonMark §6.4. An `image` has exactly four properties: `src`, its destination; `alt`, the plain text of its description; and `width` and `height`, which are `null` except in image field values (FLD-5). An image title, written inline (`![a](b "t")`) or taken from a link reference definition, is parsed as CommonMark parses it and then discarded: it is not in the tree, produces no HTML attribute, and produces no diagnostic [I14]. A definition used by an image keeps its `title` in its own `definition` node. The **plain text** of inline nodes is the concatenation of: the value of `text`, `code`, and `html-inline` nodes; LF for each `soft-break` and `hard-break`; the `alt` of `image` nodes; and the plain text of the children of other nodes. `alt` is `null` when the plain text is empty.

### MD-17. Line breaks

[I18, I19, I20] Definition.

A backslash or two or more spaces at the end of a line inside a paragraph or a multi-line setext heading make a `hard-break`; any other line ending inside a paragraph or heading is a `soft-break` (CommonMark §6.7 and §6.8). Only U+0020 characters written literally in the source immediately before the line ending count: they are removed from the preceding text and belong to the break, and two or more of them make a hard break. A space produced by a character reference, such as `&#32;`, is ordinary text: it stays in the `text` value and never makes a break hard [I19, I20].

### MD-18. Text, escapes and character references

[I21, P4, P5, X4, X5, X6, X7] Definition.

Backslash escapes (CommonMark §2.4) and entity and numeric character references (§2.5) are decoded in text, link destinations, titles, and info strings, but not in code or `text-value`s. Invalid references stay literal. Adjacent text is always one `text` node. `~~strike~~`, `==mark==`, bare URLs, and `[^1]` are plain text. A decimal or hexadecimal numeric character reference decodes to the character with that code point, with no remapping: `&#128;` is U+0080, not the Windows-1252 euro sign. A reference to code point 0, to a surrogate (U+D800 to U+DFFF), or to a code point above U+10FFFF decodes to U+FFFD.

## 15. JSON tree

### 15.1 The JSON output

The **JSON output** of a document is an object with two members: `document`, the tree, and `diagnostics`, the list of section 16. Every input has a JSON output, including invalid input. `spec/tree.schema.json` gives its shape; this section gives its meaning and exact bytes.

Every node is an object whose first member is `type` and whose second member is `range`. All other members are always present, use `null` for an absent value, and appear in the order of the table in 15.3. Numbers are decimal strings; booleans are JSON booleans.

### 15.2 Ranges

A `range` is an object `{"start": …, "end": …}`. Both are decimal strings holding UTF-8 byte offsets into the source text (section 2): the source text after removing a UTF-8 byte order mark, decoding, and replacing U+0000. The range is half-open, from `start` inclusive to `end` exclusive, with `start` ≤ `end`. A CRLF counts two bytes, a multi-byte character counts all of its bytes, and no offset falls inside a character. Line and column numbers are not serialised; tools compute them from the source text with the lines of ENC-3.

Ranges are assigned as follows:

- **Document**: from 0 to the length of the source text.
- **Blocks** (`paragraph`, `heading`, `thematic-break`, `block-quote`, `list`, `list-item`, `code-block`, `html-block`): the start is the block's first character on its first line that is not whitespace, which is its marker (`#`, `>`, a list marker, a fence) or its first content character. The end is the end of the last line on which the block or one of its descendants has a character that is not whitespace, container markers included; "the end of a line" is the offset just before its line ending, so trailing whitespace on that line is included. Thus trailing blank lines are never included, lazy continuation lines belong to their block quote, and an empty list item ends at the end of its marker line.
- **Definition**: from its `[` to the end of the line holding its last character.
- **Frontmatter**: from 0 to the end of its closing line.
- **Section**: from the start of its heading to the greatest end among its heading, properties, and children.
- **Property**: the whole property line (PROP-3). **Values**: every value node of a property (`text-value`, `markdown-value`, `number-value`, `boolean-value`, `type-name`, `schema`, `layout`, `list-mode`, `invalid-value`, and an image value) has the value's range as PROP-3 defines it, including an image value's dimensions; a link value keeps the range of its `link` node.
- **Field declaration**: the declaration's characters in the schema value.
- **Field**: its source (SCH-3, SCH-4, SCH-5).
- **Inline nodes**: exactly the source characters the node was parsed from. A `text` node covers all characters that produced its value, so an escape such as `\*` or a reference such as `&amp;` counts as written. A `code` node includes its backticks. An `italic`, `bold`, or `underline` node runs from the first delimiter character it used to the last; when a delimiter run is only partly used, the used characters are those nearest the content. A `link` or `image` node runs from its `[` or `![` to its final `)` (inline), to the `]` closing its label (full and collapsed references, including `[]`), or to the `]` closing its text (shortcut references); an autolink includes `<` and `>`. A `soft-break` runs from the first literal trailing space of its line (MD-17), if any, to the end of the line ending. A `hard-break` runs from its backslash, or from the first of its literal trailing spaces, to the end of the line ending. Leading whitespace of the next line, and whitespace removed at the end of a paragraph or heading, belongs to no node. An `html-inline` node covers its tag.

### 15.3 Nodes

| `type` | Members after `type` and `range` | Meaning |
| --- | --- | --- |
| `document` | `children` | Top-level sections and blocks, and frontmatter |
| `frontmatter` | `value` | Rejected frontmatter (DOC-2) |
| `section` | `depth`, `title`, `heading`, `properties`, `fields`, `children` | A section (SEC-1). `depth` is `"1"` to `"6"`, `title` its title text, `fields` an array for items and rows and `null` otherwise, `children` its body blocks then child sections |
| `heading` | `depth`, `children` | ATX or setext heading |
| `property` | `name`, `value` | A property line (PROP-3) |
| `field` | `name`, `value` | A supplied field of an item or row (SCH-5) |
| `paragraph` | `children` | Paragraph |
| `block-quote` | `children` | Block quote |
| `list` | `ordered`, `start`, `tight`, `mode`, `children` | List (MD-11, LST-1); `mode` is `null`, `"check"`, or `"radio"` |
| `list-item` | `checked`, `children` | List item; `checked` is `null` unless it is a task item (LST-2) |
| `code-block` | `info`, `value` | Fenced or indented code; `value` is the content with each line followed by LF |
| `thematic-break` | none | Thematic break |
| `html-block` | `value` | Rejected HTML block (MD-1) |
| `definition` | `label`, `destination`, `title` | Link reference definition (MD-8) |
| `text` | `value` | Text, never empty |
| `soft-break` | none | Soft line break |
| `hard-break` | none | Hard line break |
| `code` | `value` | Code span |
| `italic` | `children` | Emphasis |
| `bold` | `children` | Strong emphasis |
| `underline` | `children` | Underline (MD-14) |
| `link` | `destination`, `title`, `children` | Link or autolink |
| `image` | `src`, `alt`, `width`, `height` | Image (MD-16, FLD-5) |
| `html-inline` | `value` | Rejected inline HTML (MD-1) |
| `text-value` | `value` | Literal text value |
| `markdown-value` | `children` | Inline content value |
| `number-value` | `value` | Exact decimal string |
| `boolean-value` | `value` | Boolean |
| `type-name` | `value` | Value of a valid `@items` |
| `schema` | `fields` | Field declarations of a valid schema |
| `field-declaration` | `name`, `optional`, `fieldType`, `rules` | One declaration (SCH-2); `rules` is an array of strings |
| `layout` | `mode`, `columns`, `rows` | Value of a valid `@layout` |
| `list-mode` | `value` | Value of a valid `@list` |
| `invalid-value` | `raw` | A value that failed its syntax or type |

The output object's members are `document`, then `diagnostics`. A range's members are `start`, then `end`.

String values come from CommonMark's own processing. Paragraph and heading content is the text CommonMark collects before inline parsing: the lines without container markers and leading whitespace, joined with LF. So a multi-line `html-inline` value, link title, or definition label contains LF where the source had a line ending, and no leading whitespace from its continuation lines. A `code` value is CommonMark's normalised code span content (line endings become spaces). A `code-block` value is CommonMark's code block content, with each line followed by LF, and an indented code block's content has four columns of indentation removed, expanding partially consumed tabs to spaces as CommonMark does. An `html-block` value is the block's lines, after container markers but with their indentation, joined with LF and without a final LF.

### 15.4 Serialisation

The JSON output is serialised exactly as ECMAScript's `JSON.stringify(output, null, 2)` followed by one LF:

- UTF-8 without a byte order mark, with LF line endings and a final LF;
- members in the order of 15.3, one member or array element per line, indented by two spaces per level, with `": "` between a key and its value and `,` at the end of every line but the last in its object or array;
- an empty array is written `[]`;
- in strings, `"` is written `\"`, `\` is written `\\`, U+0008 `\b`, U+000C `\f`, LF `\n`, CR `\r`, TAB `\t`, any other character from U+0000 to U+001F `\u00` followed by two lowercase hexadecimal digits, and every other character, including `/`, U+007F, U+2028, U+2029, and all non-ASCII characters, as itself.

## 16. Diagnostics

A **diagnostic** is an object with the members `code`, `severity`, `message`, `range`, and `related`, in that order:

- `code` is one of the codes of `spec/diagnostics.json`.
- `severity` is the code's severity: `error` or `warning`.
- `message` is the code's message, with `{name}` replaced by the field or rule name the rule states.
- `range` is the range the rule states.
- `related` is an array of ranges: the first occurrence for duplicates, otherwise empty.

The diagnostics are sorted by `range.start`, then `range.end`, then `code`, then `message`, comparing numbers numerically and strings by their UTF-8 bytes.

A document is **valid** when it has no diagnostic of severity `error`; warnings do not make it invalid. Exactly the valid documents have HTML (section 17), and tools that export or publish MUST refuse invalid documents.

| Code | Severity | Rule | Range |
| --- | --- | --- | --- |
| `unsupported-encoding` | error | ENC-2 | 0–0 |
| `invalid-utf8` | error | ENC-1 | The inserted U+FFFD |
| `missing-title` | error | DOC-1 | 0–0 |
| `content-before-title` | error | DOC-1 | Content start to the title's line |
| `frontmatter` | error | DOC-2 | The frontmatter |
| `duplicate-title` | error | DOC-3 | The extra heading |
| `unknown-document-property` | error | DOC-4 | The property |
| `heading-level-skipped` | error | SEC-1 | The heading |
| `empty-heading` | error | SEC-2 | The heading |
| `misplaced-property` | error | PROP-1 | The line |
| `blank-line-required` | error | PROP-2 | The line |
| `invalid-property` | error | PROP-3 | The line |
| `duplicate-property` | error | PROP-4 | The later property |
| `reserved-property` | error | PROP-5 | The property |
| `invalid-type-name` | error | SCH-1 | The `items` property |
| `missing-schema` | error | SCH-1 | The `items` property |
| `invalid-schema` | error | SCH-2 | The schema value |
| `unknown-field-type` | error | SCH-2 | The type identifier |
| `unknown-rule` | error | SCH-2 | The rule identifier |
| `duplicate-field` | error | SCH-2 | The declaration |
| `duplicate-rule` | error | SCH-2 | The rule identifier |
| `invalid-field-name` | error | SCH-2 | The declaration |
| `missing-title-field` | error | SCH-3 | The schema value |
| `invalid-title-field` | error | SCH-3 | The declaration |
| `invalid-desc-field` | error | SCH-4 | The declaration |
| `rule-type-mismatch` | error | SCH-2 | The rule identifier |
| `undeclared-field` | error | SCH-5, TBL-1 | The property |
| `missing-field` | error | SCH-4, SCH-5, TBL-1 | The item's heading |
| `declaration-at-depth-six` | error | SCH-6 | The property |
| `conflicting-declarations` | error | SCH-7 | The property |
| `invalid-markdown-value` | error | FLD-1 | The value |
| `invalid-number-value` | error | FLD-2 | The value |
| `invalid-boolean-value` | error | FLD-3 | The value |
| `invalid-link-value` | error | FLD-4 | The value |
| `invalid-image-value` | error | FLD-5 | The value |
| `not-kebab-case` | error | RUL-1 | The value |
| `duplicate-value` | error | RUL-2 | The later value |
| `image-attribute-required` | error | RUL-3 | The value |
| `invalid-layout` | error | LAY-1 | The value |
| `grid-overflow` | error | LAY-2 | The `layout` property |
| `table-row-content` | error | TBL-1 | The property, block, or child heading |
| `invalid-list-mode` | error | LST-1 | The value |
| `list-without-lists` | error | LST-1 | The `list` property |
| `missing-task-state` | error | LST-2 | The list item |
| `multiple-radio-selections` | error | LST-3 | The later checked item |
| `unsupported-scheme` | error | REF-1 | The link, image, or definition |
| `invalid-url` | error | REF-1 | The link, image, or definition |
| `invalid-relative-path` | error | REF-2 | The link, image, or definition |
| `reference-outside-root` | error | REF-3 | The link, image, or definition |
| `reference-not-found` | error | REF-4 | The link, image, or definition |
| `reference-check-incomplete` | warning | REF-4 | 0–0 |
| `raw-html` | error | MD-1 | The HTML node |
| `pipe-table` | error | MD-2 | The paragraph |

## 17. HTML mapping

HTML is produced only for valid documents. It is unstyled: it carries structure and classes, never presentation. Every element has a class `typemark-` followed by its component name, as listed below; a few elements also carry `data-` attributes or the attributes HTML requires.

### 17.1 Escaping

**Escaping** a string replaces `&` with `&amp;`, `<` with `&lt;`, `>` with `&gt;`, and `"` with `&quot;`, and leaves every other character unchanged. Text content and attribute values are escaped; destinations are escaped but not percent-encoded. Attribute values are always written in double quotes.

### 17.2 Output procedure

The HTML is built by appending to an output string. **Newline** means: append LF unless the output is empty or already ends with LF. The output always ends with LF.

- **Document**: `<article class="typemark-document">`, newline, the document's children, newline, `</article>`, newline.
- **Section**: newline, `<section class="typemark-section">`, newline; its heading; its data properties as below; its body blocks; then its child sections, arranged as below; newline, `</section>`, newline.
- **Data properties**: the section's properties that are not structural (6.2), in source order. If there are none, nothing. Otherwise newline, `<dl class="typemark-properties">`, newline, then for each property `<dt class="typemark-property-name">`, the escaped name, `</dt>`, newline, `<dd class="typemark-property-value">`, its value, `</dd>`, newline; then `</dl>`, newline.
- **Child sections**: if the section has a table (TBL-1), the table below. Otherwise, if it has a layout, newline, `<div class="typemark-row">`, `<div class="typemark-column">`, or `<div class="typemark-grid" data-columns="X" data-rows="Y">`, newline, the child sections, newline, `</div>`, newline. Otherwise the child sections in order.
- **Table**: newline, `<table class="typemark-table">`, newline, `<thead class="typemark-table-head">`, newline, `<tr class="typemark-table-row">`, newline, then for each schema field `<th class="typemark-table-header">`, the escaped field name, `</th>`, newline; `</tr>`, newline, `</thead>`, newline, `<tbody class="typemark-table-body">`, newline; then for each row `<tr class="typemark-table-row">`, newline, and for each schema field `<td class="typemark-table-cell">`, the row's field value if supplied, `</td>`, newline; then `</tr>`, newline. Finally `</tbody>`, newline, `</table>`, newline. Rows are not otherwise rendered.
- **Heading**: newline, `<hN class="typemark-heading">` with N the depth, the inline children, `</hN>`, newline.
- **Paragraph**: newline, `<p class="typemark-paragraph">`, the inline children, `</p>`, newline. A paragraph directly inside a list item of a tight list is only its inline children, without tags or newlines.
- **Thematic break**: newline, `<hr class="typemark-thematic-break" />`, newline.
- **Code block**: newline, `<pre class="typemark-code-block"`, then ` data-language="L"` where L is the escaped first word of `info` (the text before the first space, tab, or LF) when `info` is not `null` and that word is not empty, then `><code class="typemark-code-block-content">`, the escaped `value`, `</code></pre>`, newline.
- **Block quote**: newline, `<blockquote class="typemark-block-quote">`, newline, its children, newline, `</blockquote>`, newline.
- **List**: newline, `<ul class="typemark-list">` for a bullet list, or `<ol class="typemark-list">` for an ordered list, written `<ol class="typemark-list" start="S">` when the start S is not `"1"`; newline; then for each item `<li class="typemark-list-item">`, its children, `</li>`, newline; then newline, `</ul>` or `</ol>`, newline.
- **Task item**: before the inline children of the item's first paragraph, `<input class="typemark-task" type="checkbox"` (or `type="radio"` when the list's mode is `radio`), then ` checked=""` when checked, then ` disabled="" /> ` (ending with one space).
- **Definition**: nothing.
- **Inline nodes**: `text` is its escaped value. `soft-break` is LF. `hard-break` is `<br class="typemark-hard-break" />` followed by LF. `code` is `<code class="typemark-code">`, the escaped value, `</code>`. `italic` is `<em class="typemark-italic">`, `bold` is `<strong class="typemark-bold">`, and `underline` is `<u class="typemark-underline">`, each followed by the children and the closing tag. `link` is `<a class="typemark-link" href="D">`, with ` title="T"` before the `>` when the title is not `null`, then the children and `</a>`. `image` is `<img class="typemark-image" src="S" alt="A"`, where A is the escaped `alt` or empty when `null`, then ` width="W"` and ` height="H"` for each of these that is not `null`, in that order, then ` />`.
- **Values** in `<dd>` and `<td>`: a `text-value` or `number-value` is its escaped value, a `boolean-value` is `true` or `false`, a `markdown-value` is its inline children, and `link` and `image` values are rendered as inline nodes.

### 17.3 Components

| Class | Element | Node |
| --- | --- | --- |
| `typemark-document` | `article` | document |
| `typemark-section` | `section` | section |
| `typemark-heading` | `h1` to `h6` | heading |
| `typemark-properties`, `typemark-property-name`, `typemark-property-value` | `dl`, `dt`, `dd` | data properties |
| `typemark-row`, `typemark-column`, `typemark-grid` | `div` | layout |
| `typemark-table`, `typemark-table-head`, `typemark-table-body`, `typemark-table-row`, `typemark-table-header`, `typemark-table-cell` | `table`, `thead`, `tbody`, `tr`, `th`, `td` | table |
| `typemark-paragraph` | `p` | paragraph |
| `typemark-thematic-break` | `hr` | thematic break |
| `typemark-code-block`, `typemark-code-block-content` | `pre`, `code` | code block |
| `typemark-block-quote` | `blockquote` | block quote |
| `typemark-list`, `typemark-list-item`, `typemark-task` | `ul` or `ol`, `li`, `input` | list |
| `typemark-italic`, `typemark-bold`, `typemark-underline`, `typemark-code` | `em`, `strong`, `u`, `code` | inline formatting |
| `typemark-link`, `typemark-image`, `typemark-hard-break` | `a`, `img`, `br` | links, images, breaks |

## 18. Conformance fixtures

### 18.1 Format

Fixtures live in `tests/conformance/fixtures`. A fixture named *N* consists of:

- `N.tmd`: the input bytes, which may include a byte order mark, any line endings, and invalid UTF-8.
- `N.json`: the exact JSON output (section 15).
- `N.html`: the exact HTML (section 17). It exists if and only if the fixture is valid.

Names are lowercase and start with the ID of the fixture's main rule, then `valid` or `invalid`, then a short description, such as `prop-3-invalid-no-space`. The fixture directory also holds the files that fixtures reference, such as `images/photo.png`. Every fixture is processed with its own directory as the root (REF-3), and with a file system unless its index options say otherwise (18.2). Git must not convert line endings in fixtures; `.gitattributes` unsets the `text` attribute for them (`-text`), so Git stores and checks them out byte for byte.

### 18.2 Index

`tests/conformance/index.json` maps every rule ID to the fixtures that exercise it:

```json
{
  "root": "fixtures",
  "options": {
    "ref-4-invalid-no-file-system": { "fileSystem": false }
  },
  "rules": {
    "PROP-3": { "valid": ["prop-3-valid-trailing-space"], "invalid": ["prop-3-invalid-no-space"] }
  }
}
```

`root` is the fixture directory relative to the index.

`options` maps a fixture name to how it is run. The only option is `fileSystem`: when it is `false`, the fixture is processed as text without a file system or source path, as WASM `parse(source)` and unsaved editor buffers are, so REF-3 and REF-4 are skipped and `reference-check-incomplete` may appear (REF-4). Fixtures without options run with a file system. `reference-check-incomplete` appears in a fixture if and only if that fixture has `"fileSystem": false` and a destination that passed REF-2.

Every ID in `spec/rules.json`, rule or definition, has at least one `valid` and at least one `invalid` fixture, and a fixture may be listed under several IDs:

- A `valid` fixture for any ID has no diagnostics at all.
- An `invalid` fixture for a **rule** has at least one diagnostic with a code of that rule. A rule with an error-severity code has at least one invalid fixture with an error of that rule.
- An `invalid` fixture for a **definition** has at least one error-severity diagnostic, from any rule.
- Every fixture listed under a definition, valid or invalid, contains the definition's construct. `spec/rules.json` names it in the `construct` member, which is `null` for rules. The constructs are: `carriage-return` (the source has a CR), `tab` (the source has a tab), `thematic-break`, `atx-heading` and `setext-heading` (a `heading` whose source starts, or does not start, with `#`), `indented-code-block` and `fenced-code-block` (a `code-block` whose source does not start, or starts, with three backticks or tildes), `definition`, `paragraph`, `block-quote`, `list`, `code-span` (a `code` node), `italic-or-bold`, `underline`, `link`, `image`, `line-break` (a `soft-break` or `hard-break`), and `escape-or-reference` (a `text` node whose source contains `\` or `&` and differs from its value).

Every diagnostic code appears in at least one fixture. A fixture is **valid** when it has no error-severity diagnostic, and its HTML file exists exactly when it is valid. So a fixture whose only diagnostic is a warning, such as `ref-4-invalid-no-file-system`, is listed as invalid for REF-4 and still has an HTML file.

### 18.3 The check

From the repository root:

```sh
npm ci --prefix spec/check && npm run check --prefix spec/check
```

It needs Node.js 18 or later and fails if: the grammar does not parse, references an undefined production, or disagrees with `spec/grammar-tests.json`; the codes, rules, or decisions disagree with each other or with this document, or a decision has an unknown ruling or status; any ID lacks a valid or an invalid fixture, or a fixture breaks the conditions of 18.2 for an ID it is listed under; the index names a missing file, omits a fixture file, or has an unknown option; a diagnostic code appears in no fixture, or `reference-check-incomplete` appears in a fixture that runs with a file system, or a fixture without a file system reports REF-3 or REF-4 errors; a fixture's JSON does not validate against the schema, is not in the serialisation of 15.4, has members out of order, or breaks a range invariant; a diagnostic's code is unknown or its severity, message, or order is wrong; or a fixture's HTML is missing, unexpected, or different from the mapping of section 17 applied to its tree.

## Appendix A. Decisions

The audit in issue 2 lists every CommonMark 0.31.2 feature and common extension with a row ID. None of its rows had been decided when this draft was written, so every ruling below is **provisional**. The rulings follow the audit's stated direction: remove pipe tables and frontmatter, add the typing and layout systems, keep the rest of CommonMark as it is, and accept alternative spellings. They also follow the standing decisions of the roadmap: one typed tree, one JSON serialisation, and unstyled class-based HTML.

Changing a ruling is a local edit: the rules that cite its ID, and the fixtures that `tests/conformance/index.json` lists for those rules.

Rulings are `keep` (CommonMark behaviour unchanged), `restrict` (kept with an added requirement), `change` (different behaviour), or `remove` (not supported; detected as an error, or left as literal text where stated).

Each row has a status: `provisional` means the owner has not ruled on the row yet, so the behaviour may change; `decided` means the owner has ruled and the row is settled. No other status is allowed. Every row is currently `provisional`.

| ID | Feature | Ruling | Behaviour | Rationale | Status |
| --- | --- | --- | --- | --- | --- |
| P1 | Line endings | keep | LF, CR, and CRLF are line endings and may be mixed; string values use LF (ENC-3) | CommonMark; editors produce all three | provisional |
| P2 | Tabs | keep | CommonMark tab stops in Markdown; in property lines and schemas a tab separates tokens like a space (ENC-4) | Direction: keep, and alternative spellings are accepted | provisional |
| P3 | NUL | keep | U+0000 becomes U+FFFD without a diagnostic (ENC-1) | CommonMark security rule | provisional |
| P4 | Backslash escapes | keep | All CommonMark escapes; `\@` is the ordinary escape for a literal line-initial `@`; `text-value`s are literal (PROP-1, MD-18) | Needs no new escape | provisional |
| P5 | Character references | keep | Decoded as CommonMark decodes them, numeric references to their code point without Windows-1252 remapping; not in code or `text-value`s (MD-18) | Direction: keep | provisional |
| L1 | Thematic breaks | keep | CommonMark thematic breaks, except on the first line (DOC-1, MD-3) | Direction: keep | provisional |
| L2 | ATX headings | restrict | CommonMark ATX syntax; section headings must yield text (SEC-2) and must not skip a level when descending (SEC-1) | Sections need titles and a sound hierarchy for collections | provisional |
| L3 | Setext headings | keep | CommonMark setext headings, which create sections and may carry a property block (MD-5) | Direction: keep | provisional |
| L4 | Indented code blocks | keep | CommonMark (MD-6) | Direction: keep | provisional |
| L5 | Backtick fences | keep | Any CommonMark backtick fence (MD-7) | Direction: keep | provisional |
| L6 | Tilde fences | keep | CommonMark (MD-7) | Alternative spellings are accepted | provisional |
| L7 | Info strings | keep | Any info string; the first word becomes `data-language` in HTML (MD-7) | Direction: keep | provisional |
| L8 | HTML blocks | remove | Recognised as CommonMark recognises them, comments included, and reported as `raw-html`; no HTML output (MD-1) | Raw HTML cannot be typed, breaks the class contract, and is unsafe in converters | provisional |
| L9 | Link reference definitions | keep | Kept as `definition` nodes with no HTML output; destinations validated (MD-8, REF-1) | Direction: keep | provisional |
| L10 | Paragraphs | keep | CommonMark (MD-9) | Direction: keep | provisional |
| L11 | Blank lines | restrict | CommonMark, plus: nothing before the title (DOC-1), and a blank line or heading after a property block (PROP-2) | The title owns the document; property blocks need a clear end | provisional |
| C1 | Block quotes | keep | CommonMark (MD-10) | Direction: keep | provisional |
| C2 | Lazy continuation | keep | CommonMark (MD-10, MD-11) | Direction: keep | provisional |
| C3 | Blocks nested in quotes | keep | CommonMark; headings in quotes are not sections; block nesting is limited to depth 64 (MD-10) | Direction: keep | provisional |
| C4 | Bullet marker `-` | keep | CommonMark (MD-11) | Direction: keep | provisional |
| C5 | Bullet markers `*` and `+` | keep | CommonMark (MD-11) | Alternative spellings are accepted | provisional |
| C6 | Ordered markers | keep | `1.` and `1)` lists are kept; `@list: numbered` is dropped (MD-11, LST-1) | Direction: keep; one way to number a list | provisional |
| C7 | Ordered start number | keep | Kept as `start` and the HTML `start` attribute (MD-11) | Direction: keep | provisional |
| C8 | Multi-block list items | keep | CommonMark (MD-11) | Direction: keep | provisional |
| C9 | Nested lists | keep | CommonMark indentation rules; block nesting is limited to depth 64 (MD-10, MD-11) | Direction: keep | provisional |
| C10 | Empty list items | keep | CommonMark; an empty item in a check or radio list is `missing-task-state` (MD-11, LST-2) | Direction: keep | provisional |
| C11 | Tight and loose lists | keep | Kept as `tight` and CommonMark's paragraph rendering (MD-11) | Direction: keep | provisional |
| C12 | List interrupting a paragraph | keep | CommonMark (MD-11) | Direction: keep | provisional |
| I1 | Code spans | keep | CommonMark (MD-12) | Direction: keep | provisional |
| I2 | `*emphasis*` | keep | `italic` (MD-13) | Direction: keep | provisional |
| I3 | `_emphasis_` | keep | `italic` (MD-13) | Alternative spellings are accepted | provisional |
| I4 | `**strong**` | keep | `bold` (MD-13) | Direction: keep | provisional |
| I5 | `__strong__` | keep | `bold`, as in CommonMark; underline moves to `++` (MD-13, MD-14) | Alternative spellings are accepted | provisional |
| I6 | Nested emphasis | keep | CommonMark, so `***x***` is italic containing bold; inline nesting is limited to height 64 (MD-13) | Direction: keep | provisional |
| I7 | Unmatched delimiters | keep | Literal text (MD-13) | Direction: keep | provisional |
| I8 | Inline links | restrict | CommonMark syntax with at most 32 nested parentheses in a destination; destinations must be `https`, `mailto`, or relative paths (MD-15, REF-1, REF-2) | Reference validation is a Typemark addition and blocks unsafe schemes | provisional |
| I9 | Link titles | keep | `title` member and HTML `title` attribute (MD-15) | Direction: keep | provisional |
| I10 | Angle-bracket destinations | keep | CommonMark syntax; the destination must still be valid, so spaces need `%20` (MD-15, REF-2) | Direction: keep | provisional |
| I11 | Images inside link text | keep | CommonMark (MD-15) | Direction: keep | provisional |
| I12 | Reference links | keep | Full, collapsed, and shortcut (MD-8) | Direction: keep | provisional |
| I13 | Inline images | restrict | CommonMark syntax; sources must be `https` or relative paths (REF-1, REF-2) | Reference validation is a Typemark addition | provisional |
| I14 | Image titles and reference images | change | Reference images are kept; an image title is parsed as CommonMark parses it and discarded, without a diagnostic (MD-8, MD-16) | The roadmap fixes `image` at four properties (`src`, `alt`, `width`, `height`); discarding keeps CommonMark syntax valid | provisional |
| I15 | Formatting in image alt text | keep | `alt` is the plain text of the description, as CommonMark renders it (MD-16) | Direction: keep | provisional |
| I16 | Autolinks | keep | CommonMark; their destinations are validated, so `<http://…>` is an error (MD-15, REF-1) | Direction: keep | provisional |
| I17 | Raw inline HTML | remove | Recognised as CommonMark recognises it and reported as `raw-html` (MD-1) | As L8 | provisional |
| I18 | Backslash hard break | keep | `hard-break` (MD-17) | Direction: keep | provisional |
| I19 | Two-space hard break | keep | `hard-break`, as in CommonMark; only literal spaces count, not `&#32;` (MD-17) | Direction: keep | provisional |
| I20 | Soft line breaks | keep | `soft-break`; HTML writes LF (MD-17) | Direction: keep | provisional |
| I21 | Plain text | keep | CommonMark (MD-18) | Direction: keep | provisional |
| X1 | Pipe tables | remove | Detected and reported as `pipe-table`; `@table` is the only table form (MD-2, TBL-1) | Named for removal in the direction | provisional |
| X2 | Frontmatter | remove | Detected and reported as `frontmatter`; metadata goes in the title's property block (DOC-2) | Named for removal in the direction | provisional |
| X3 | Task list items | restrict | Task markers exist only in `@list: check` and `@list: radio` sections, where they are required; elsewhere they are literal text (LST-2) | Keeps CommonMark output elsewhere and gives list modes a meaning | provisional |
| X4 | Strikethrough | remove | Not recognised; `~~x~~` is literal text with no diagnostic (MD-18) | Not CommonMark; the smallest choice is no syntax | provisional |
| X5 | Highlight | remove | Not recognised; literal text with no diagnostic (MD-18) | As X4 | provisional |
| X6 | Extended autolinks | remove | Not recognised; bare URLs are plain text (MD-18) | As X4 | provisional |
| X7 | Footnotes | remove | Not recognised; `[^1]` is text, and `[^1]: x` is an ordinary link reference definition (MD-18) | As X4 | provisional |
| DEP-1 | I5 and underline | change | `__x__` is bold; underline is written `++x++` (MD-14) | Keeps CommonMark bold and keeps underline with the markdown-it `++` spelling | provisional |
| DEP-2 | C6 and `@list: numbered` | change | Ordered markers are kept, and the `numbered` and `bullets` list modes are removed (LST-1) | Markers already say whether a list is numbered | provisional |
| DEP-3 | X3 and check/radio | restrict | Task markers only in check and radio sections; check means independent states, radio at most one checked item per list (LST-1, LST-2, LST-3) | Radio stays distinguishable from check, and lists elsewhere stay CommonMark | provisional |
| DEP-4 | X1 and `@table` | keep | `@table` is the only table form (MD-2, TBL-1) | Follows X1 | provisional |
| DEP-5 | L1 and X2 on line one | change | The first line must start the title; `---` lines enclosing the first lines are frontmatter and an error; a lone `---` there is a thematic break and an error; thematic breaks elsewhere are kept (DOC-1, DOC-2, MD-3) | No first-line ambiguity remains | provisional |
| UND-1 | Unclosed code fence | keep | Runs to the end of its container or the document, without a diagnostic (MD-7) | CommonMark | provisional |
| UND-2 | `[foo]: /url` definition | keep | A definition, whose absolute destination fails REF-2 (MD-8, REF-2) | Follows L9 and the reference rules | provisional |
| UND-3 | List directly under a paragraph | keep | CommonMark (MD-11) | Follows C12 | provisional |
| UND-4 | One to three leading spaces | keep | Allowed on paragraphs and headings, the title included (MD-4, MD-9) | CommonMark | provisional |
| UND-5 | Several spaces after heading hashes | keep | Allowed and not part of the content (MD-4) | CommonMark | provisional |
| UND-6 | Encoding, byte order mark, trailing whitespace | restrict | UTF-8 only; a UTF-8 byte order mark is ignored; a UTF-16 or UTF-32 byte order mark is an error; invalid bytes are errors; trailing whitespace is stripped from headings and trimmed from property values (ENC-1, ENC-2, PROP-3, MD-4) | One encoding keeps byte offsets unambiguous | provisional |

## Appendix B. Not specified here

Deferred by the roadmap: lenient reading of `.md` files, exact source-preserving serialisation, stable IDs and references (including anchors and `#fragment` links), media packaging, and version migration. Application profiles own page formats, export settings, and themes, and cannot add alternative core spellings or property ownership rules. Renderers own visual design, and they may offer temporary layout overrides that use the vocabulary of section 10 and respect LAY-2.
