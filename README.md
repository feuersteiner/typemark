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
