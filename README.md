# Typemark specification

**v0.1 draft; specification only.** Typemark adds properties, typed sections, and layout to Markdown. No parser, renderer, CLI, or LSP exists yet. **Must** and **must not** mark requirements.

Each operation has one spelling; alternatives are errors. Properties belong to their opening section and never inherit. Application profiles such as Open Doc own page formats (Letter/A4/A5), page geometry, export settings, and themes. Visual design belongs to renderers.

```md
# Project plan
@author: Alice

## Projects
@items: card
@card: title(text) thumb(image) desc(markdown) slug(text kebab unique)
@layout: grid(2, 1)

### Weather app
@slug: weather-app
@thumb: ![Weather preview](images/weather.webp)

Local forecasts with hourly updates.

### Notes app
@slug: notes-app
@thumb: ![Notes preview](images/notes.webp)

A quiet place to collect ideas.
```

## 1. Documents and sections

Line one must be `# ` followed by a nonempty title. Exactly one level-one heading is allowed; it owns the document. Leading blank lines, frontmatter, metadata before the title, and `@title` are errors. Optional `@author` is literal text in the title's opening property block, in any order. It is the only core document metadata; additional metadata requires an application profile. Structural declarations may also appear there.

Subsections use `##` through `######`. All headings start at column zero, with one ASCII space after the hashes and no closing hash markers; their titles must yield nonempty text under section 3's extraction rule. Descending cannot skip a level. A section ends at the next heading of equal or shallower depth, or EOF. Direct children are one level deeper. Headings inside fenced code or quotes never create sections.

## 2. Properties

A property block starts immediately beneath its heading and contains consecutive `@name: value` lines. A blank line, heading, or EOF ends it. Body content requires a blank line after the heading or property block; a following heading does not.

Properties belong only to that section; paragraphs, lists, and children cannot receive them. A block needing independent properties needs a section.

Names match `[a-z][a-z0-9-]*`, followed immediately by a colon and at least one ASCII space. Values are nonempty, single-line, and trimmed of outer ASCII spaces/tabs. Duplicate properties are errors; order is insignificant. Quotes, interpolation, variables, inline comments, and multiline values have no special syntax. `@title`, `@desc`, and `@version` are invalid; the draft revision belongs to this specification.

`items`, `layout`, `table`, and `list` are reserved structural names; unknown structural values are errors. Untyped non-document sections may carry text data properties such as `@owner: Bob`, without layout or styling effects. Typed items accept only declared fields and permitted structural declarations.

A column-zero `@` line outside an opening property block is an error; write `\@` for a literal start. Property-looking lines inside code fences remain code.

## 3. Collections and schemas

`@items: card` names a local type; `@card: ...` supplies its schema. Both must appear together. Type names follow the property-name grammar and cannot be structural names, `title`, `desc`, or `version`. A schema property cannot collide with another property role on its owning section: document metadata (including `author` and profile names) or an outer schema's fields. `author` remains valid as an item field. Names such as `card` and `task` do not import predefined fields.

Every direct child is an item governed by that schema. Introductory content may precede the first item; subsequent content follows heading ownership, with no collection footer. Empty collections are valid. Bullets are not collection items. Nested sections are additional item content, not siblings or sources of parent fields. Nested collections declare their own schemas. Level-six sections cannot declare collections or tables.

Each field declares exactly one base type, followed by space-separated rules:

```text
name(type rule rule)
name?(type rule rule)
```

Field names use the property-name grammar. Declarations and their inner tokens are separated by one or more ASCII spaces, with no padding inside parentheses; tabs are invalid. `?` means optional; otherwise the field is required. Rules may be omitted. Declaration order defines field and table-column order. Bare fields, empty parentheses, multiple base types, duplicate fields/rules, commas, and unknown tokens are errors.

| Type | Value contract |
| --- | --- |
| `text` | Nonempty literal text; preserve markup characters and backslashes |
| `markdown` | Nonempty inline content using canonical formatting |
| `number` | Exact finite decimal without units or exponent |
| `boolean` | Exactly `true` or `false` |
| `link` | Exactly one `[label](destination)` |
| `image` | Exactly one `![alternative text](destination)` |

Numbers match `-?(0|[1-9][0-9]*)(\.[0-9]+)?`.

Types never follow from field names: `thumb(image)` and `portrait(image)` use the same mechanism. Link/image fields cannot contain bare URLs or surrounding prose. Labels, alternative text, and destinations must be nonempty. Link labels use inline Markdown and must yield text. Image alternative text decodes punctuation escapes but does not interpret formatting.

Every schema must declare required `title(text)`, optionally with compatible rules. Its value is extracted from the item's inline-parsed heading: discard formatting wrappers, retain text, code content, and link-label text, omit images, then trim outer spaces/tabs. Thus `**Alpha**` and `[Alpha](https://example.com)` both yield `Alpha`; an image-only heading is invalid. This extraction also defines whether a paragraph contains text. Properties of type `text` instead retain their trimmed literal value.

`desc` may only be declared as `desc(markdown)` or `desc?(markdown)`. Its source is the first direct body paragraph containing text, excluding image-only paragraphs and paragraphs in quotes, lists, or child sections. `@desc` is invalid. All other fields come from properties.

Later paragraphs, images, and nested sections remain additional content. Renderers must preserve it and make it accessible when compact views omit it. Required values cannot be blank. Optional means absent; a supplied value must satisfy its type and rules. `null` has no special meaning: it is valid text, but is not an absent value.

Structural names and `version` cannot be fields. Nested collections may add structural declarations if property roles do not collide. Undeclared properties are errors; parent properties cannot supply missing fields.

## 4. Rules and uniqueness

Rules validate without rewriting values. Unknown rules are errors; executable validators and additional case formats are outside this draft.

| Rule | Types | Requirement |
| --- | --- | --- |
| `kebab` | `text` | Match `[a-z0-9]+(-[a-z0-9]+)*` exactly |
| `unique` | `text`, `number`, `boolean`, `link`, `image` | No equal supplied values among sibling items |

For example, `slug(text kebab unique)` requires kebab-case text distinct within its collection. Applying `kebab` to another type is a schema error.

Uniqueness compares case-sensitive text from the defined field source; exact decimal values (`1` equals `1.00`, `-0` equals `0`); booleans; or parsed link/image destinations after punctuation escapes. Labels and alternative text do not count. Destinations compare exactly, without percent decoding, fetching, filesystem resolution, case folding, or URL normalization. Missing optional values do not collide. Scope is one collection or table; separate, parent, and nested collections are independent. Fields without `unique` allow duplicates; `markdown` cannot be unique.

## 5. Layout

`@layout` arranges direct child sections in source order:

| Value | Arrangement |
| --- | --- |
| `row` | Horizontal |
| `column` | Vertical; default |
| `grid(x, y)` | `x` columns, `y` rows; left to right, then top to bottom |

Both dimensions match `[1-9][0-9]*`. Write one space after the comma: `grid(2, 3)`. Fewer than `x * y` children leave empty positions; more is an error, without resizing, pagination, or overflow. Row and column have no child-count limit. A layout without children is valid. Bare `grid`, nonpositive dimensions, `list`, and `table` are invalid layout values.

Collection items are those same direct children. Introductory content precedes the arrangement. Layout never arranges words, paragraphs, or list entries. Tables cannot declare layout, but a parent may arrange a table section alongside others. Pixels, spacing, colors, fonts, borders, and positions are outside core layout.

Renderers may offer temporary source-preserving overrides using this vocabulary and validating capacity. Layout changes preserve field requirements, values, identity, and source order.

## 6. Tables

`@table` declares a typed column schema. Direct child headings supply rows; properties supply cells using the same field rules as collections. Fragment:

```md
## Tasks
@table: title(text) owner(text) status(text)

### Write proposal
@owner: Alice
@status: Draft

### Review budget
@owner: Bob
@status: Ready
```

Column order follows the schema; headers equal field names. The heading supplies `title`; a description paragraph supplies `desc` when declared. Every required cell must be supplied; absent optional cells are empty. Types and uniqueness apply normally.

A table cannot declare `@items`, `@layout`, or `@list`. Introductory content is allowed before the first row, with default bullet mode for lists. Rows contain only declared cells: their sole permitted body block is one text-containing paragraph for a declared `desc`. Extra blocks, nested sections, and structural declarations on rows are errors. Empty tables retain headers. Merged cells, hidden columns, formulas, and cell styling are outside core.

## 7. Lists

Every entry uses `- `; its section declares the mode:

| Property | Entry | Behavior |
| --- | --- | --- |
| `@list: bullets` | `- Item` | Bullets; default |
| `@list: numbered` | `- Item` | Generated numbers starting at 1 in source order |
| `@list: check` | `- [ ] Item` / `- [x] Item` | Independent unchecked/checked states |
| `@list: radio` | `- [ ] Item` / `- [x] Item` | At most one selected sibling per group |

Fragment:

```md
## Priority
@list: radio

- [ ] Normal
- [x] High
- [ ] Urgent
```

Every entry requires nonempty textual content. Check/radio entries require exactly `[ ] ` or `[x] ` before that content. Bare `-`, missing state/text, and `- [x]Item` are errors. Zero radio selections is valid. Writable renderers must clear the previous sibling selection atomically when selecting another.

`@list` applies to every list in that section, including nested lists, without inheriting into child sections; it requires at least one directly owned list. Different modes need separate sections. A blank line or non-list block ends a contiguous list group. Root entries start at column zero; nested entries indent with exactly two ASCII spaces per level, without tabs or skipped levels. Each parent's child entries form a sibling group; nested descendants do not split their parent's group. Radio selection is independent per group; numbering restarts at 1 per group. Entries occupy one physical line of inline Markdown and cannot own properties.

Alternate CommonMark list markers (`*`, `+`, and numeric markers) are errors. Leading `[ ]`, `[x]`, `[X]`, `( )`, and `(x)` are reserved state tokens; only the first two are valid, in check/radio modes. Escape a leading token for literal text. List modes and states do not declare layout or styling.

## 8. Canonical Markdown

Retained constructs follow [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) with the overrides below. Explicitly excluded constructs produce diagnostics. Other punctuation stays literal: `2 * 3`, `file_name.txt`, `[draft]`, and `x^2` are prose. Syntax scanning excludes code, literal `text` properties, destinations, and image alternative text except for their stated rules. Repository documentation is ordinary Markdown; only examples presented as Typemark source follow these restrictions. Examples without a document title are fragments.

### Inline syntax

| Operation | Spelling |
| --- | --- |
| Bold | `**text**` |
| Italic | `*text*` |
| Underline | `__text__` |
| Code | Backtick delimiters |
| Link | `[label](destination)` |
| Image | `![alternative text](destination)` |

Bold/italic use CommonMark's double/single-asterisk rules; underline uses double-underscore delimiter rules with underline meaning. Single-underscore emphasis is invalid. Formats may nest, but cannot cross, self-nest redundantly, or enclose empty/whitespace-only content. Unescaped runs eligible to open or close formatting under those flanking rules must match; asterisk runs longer than three and underscore runs of three or more are invalid formatting candidates. Noncandidate punctuation stays literal.

Formats sharing an exact span must nest bold → underline → italic: `**__*text*__**`. For coextensive bold/italic, `***text***` parses as bold outside italic; other delimiter-order aliases are invalid. Partial spans retain ordinary delimiter matching: `*alpha **beta***` is italic containing bold on `beta`; `***alpha** beta*` is italic containing bold on `alpha`. `**Important: *review* this**` is also valid.

Links cannot contain links or images. Use exactly `](destination)`, without angle wrappers, padding, whitespace, or title strings. Literal destination parentheses require backslash escapes; parsed destinations decode punctuation escapes once. Reference links and autolinks are errors; bare URLs remain unlinked text.

Backslash escapes one ASCII punctuation character; escape literal markup where it would form a construct. Escapes do not activate inside code. Code spans follow CommonMark content rules and use the smallest positive backtick-run length absent from their content. Raw HTML and CommonMark named/numeric character references are errors in Markdown contexts, including destinations and image alternative text; use literal Unicode or punctuation escapes. Matched `~~…~~` and `==…==` with nonempty same-line content are rejected extension forms. No other annotation syntax is recognized.

### Blocks

- Headings, lists, and tables use only the forms above; Setext headings are errors. Reject pipe syntax: a line starting and ending with unescaped `|`, or a delimiter row of two or more `:?-+:?` cells separated by pipes, with optional spaces and outer pipes.
- Paragraphs are blank-line separated; soft wraps become spaces. End-of-line backslash is the only explicit hard break; two trailing spaces do not create one.
- Every block-quote line starts with `> `; an empty quoted line separates paragraphs. After removing that one prefix, only inline paragraphs are allowed. Unescaped headings, properties, lists, nested quotes, and fences are errors; quotes create no sections or list groups. Lazy continuation is invalid.
- Code blocks use matching column-zero backtick fences. Fence length is the smallest length of at least three greater than any content backtick run. An optional language identifier matching `[a-z][a-z0-9-]*` immediately follows the opening fence; the closing fence contains only its delimiter. Fenced content is literal. Tilde fences and indented code are errors.

Thematic breaks and raw HTML blocks recognized by CommonMark are errors. Only the operations defined here are interpreted; punctuation is not scanned for unspecified extensions.

## 9. References

Links accept `https://` URIs with nonempty hosts under [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986), `mailto:` URIs under [RFC 6068](https://www.rfc-editor.org/rfc/rfc6068), or relative file paths. Images accept only HTTPS or relative file paths. Other schemes are invalid.

Relative paths use RFC 3986 `path-noscheme`: slash-separated, without a leading slash, query, or fragment. Percent escapes must decode once to valid UTF-8 for file lookup; decoded separators, backslashes, and NUL are invalid within segments. Thus `images/site%20plan.png` names `images/site plan.png`; `//host/path` and `plan.pdf#budget` are invalid. Resolve from the source file's directory. Files must exist when source location and filesystem are available; otherwise report incomplete reference checking. Packaged assets, anchors, and stable IDs need separate specifications.

Remote references are syntax-checked without fetching or proving availability. Renderers report unavailable assets. Reference checks are separate from type and uniqueness checks.

## 10. Validation and tooling

Editor diagnostics, CLI validation, previews, and export must share one parser, source-located tree, and validator covering ownership, schemas, field sources, types/rules, layouts, tables, lists, and references.

The LSP must provide:

- Diagnostics for violations of the rules above, including missing/duplicate titles, misplaced/duplicate properties, hierarchy, schema/field/type/rule errors, invalid values, uniqueness conflicts, noncanonical syntax, layout capacity, and selection state.
- Completion for types, compatible rules, structural properties/values, and current collection fields.
- Source ranges on invalid values; missing fields point to item headings; duplicates identify both occurrences.
- Explicit edit actions to insert missing property placeholders, canonicalize spellings, or apply formatting suggestions. Placeholders do not satisfy validation; fixes never apply silently.

Invalid drafts may preview with visible diagnostics. Export and publishing must fail on validation errors. Incomplete reference checks must be distinguished from a successful full check. Tools must not invent values, inherit missing fields, rewrite silently, or change selection state inconsistently.

## 11. Remaining work

Before implementation: machine-readable grammar and conformance fixtures, exact source-preserving serialization, stable IDs/references, media packaging, and version migration. Fixtures must exercise these rules; no checks exist yet. Document/deck profiles, application forms, page formats, export, and themes remain separate and cannot add alternate core spellings or property-ownership rules.
