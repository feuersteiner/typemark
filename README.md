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
