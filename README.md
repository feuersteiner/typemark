# Typemark

[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white)](https://discord.gg/BvNZXkmed2)

Markdown with native properties, typed sections, and layout declarations.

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

This file is the whole project on `main`.
It holds the format, the design, the state of the code and the open questions.
The v1 code lives in seven closed pull requests; see [Status](#status).

## Contents

- [Why](#why)
- [The format](#the-format)
- [Architecture](#architecture)
- [Status](#status)
- [Open questions and roadmap](#open-questions-and-roadmap)

## Why

Typemark is Markdown plus a small type and layout system.
It adds section properties, typed collections, typed tables and layout.
A validator checks every document against its own declared schemas.
Every tool reads one typed tree, serialised as one JSON format.
Valid documents render to unstyled HTML with stable class names.
Everything else is CommonMark 0.31.2.

## The format

This is a condensed form of the v1 spec, version `1.0.0-draft`.
The full text is `spec/typemark.md` in pull request #3.
Rules that depend on an undecided Markdown feature are provisional.
They are listed under [Markdown features](#markdown-features-issue-2).
Source files use the `.tmd` extension.

### Source text

- Input is UTF-8. A UTF-8 byte order mark is dropped silently.
- A UTF-16 or UTF-32 byte order mark stops processing: `unsupported-encoding`.
- Each invalid byte sequence becomes U+FFFD with `invalid-utf8`.
- U+0000 becomes U+FFFD without a diagnostic.
- Line endings are LF, CR or CRLF, and may be mixed.
- Every position is a UTF-8 byte offset into the decoded text.
- Tabs follow CommonMark tab stops inside Markdown.
- In property lines and schemas a tab separates tokens like a space.

### Markdown

Anything this spec does not override is CommonMark 0.31.2.

Typemark changes only these things:

- Property lines under headings (see Properties).
- Frontmatter is detected and rejected.
- `++text++` is underline. `__text__` stays bold, as in CommonMark.
- Raw HTML, block or inline, is kept in the tree and reported as `raw-html`.
- Pipe tables are reported as `pipe-table`. Use `@table` instead.
- Task markers exist only in `check` and `radio` list sections.
- Link and image destinations are validated (see References).

Kept as CommonMark has them:

- Setext headings, indented code, tilde fences, any info string.
- `*`, `+` and ordered list markers, start numbers, loose lists.
- `_x_` italic, `__x__` bold, `***x***` as italic around bold.
- Reference links and images, link titles, autolinks, angle-bracket destinations.
- Thematic breaks, except on the first line.
- Backslash and two-space hard breaks.

Not recognised, so plain text with no diagnostic:

- `~~strikethrough~~`, `==highlight==`, bare URLs, `[^1]` footnotes.

Fixed details:

- Image titles are parsed and discarded.
- Block quotes, lists and list items nest at most 64 deep.
- Inline nesting stops at height 64: 63 nested emphasis spans parse.
- A link destination may nest at most 32 parentheses.
- A link label holds at most 999 characters.
- When two definitions share a label, the first one wins.
- Numeric references are not remapped: `&#128;` is U+0080.
- References to 0, surrogates or above U+10FFFF become U+FFFD.
- Only literal trailing spaces make a hard break, never `&#32;`.

### Documents and sections

- The title is the first top-level `#` heading. It is required: `missing-title`.
- The title must start the file: `content-before-title`.
- Up to three spaces before the title's `#` are allowed.
- `---` or `+++` fences around the first lines are frontmatter: `frontmatter`.
- A lone `---` on line one is a thematic break, so `content-before-title`.
- A second level-one heading is `duplicate-title`.
- The title allows one data property, `@author`, as literal text.
- Any other data property on the title is `unknown-document-property`.
- Every heading outside block quotes and lists starts a section.
- A setext `=` heading has depth 1, a `-` heading depth 2.
- A section holds its body blocks, then its child sections.
- A child may be at most one level deeper: `heading-level-skipped`.
- A section's title is its heading's text, without images or HTML.
- An empty title is `empty-heading`.

### Properties

A property block is the run of `@` lines right after a top-level heading.

```md
## Weather app
@slug: weather-app
@stars: 12

Body text starts after a blank line.
```

- Syntax: `@name: value`, with at least one space or tab after the colon.
- A name is a lowercase letter, then lowercase letters, digits or `-`.
- A value is one line: no quoting, escaping, continuation or comments.
- Trailing whitespace is trimmed from the value.
- A malformed line is `invalid-property`.
- After a property block comes a blank line or a heading: `blank-line-required`.
- An `@name:` line anywhere else is `misplaced-property`.
- Code blocks, HTML blocks and frontmatter are exempt.
- Write `\@` for a literal `@` at line start.
- `@alice thanks` is not property-shaped, so it is plain text.
- Properties apply to their own section only. Children never inherit them.
- A repeated name is `duplicate-property`.
- `title`, `desc` and `version` are reserved: `reserved-property`.

Each section has a role that decides how properties are read:

- document: every level-one section.
- item: a direct child of a valid collection.
- row: a direct child of a valid table.
- plain: every other section.

Structural properties declare shape:

- `items`, `layout`, `table`, `list`, and the schema named by `@items`.
- They are processed in that order: `table`, `items`, `layout`, `list`.

Every other property is a data property:

- In document and plain sections, its value is literal text.
- In items and rows, its value has the declared field's type.
- In items and rows, an undeclared name is `undeclared-field`.
- Literal text means no Markdown, escapes or character references.

### Collections and schemas

`@items: T` plus a property `@T` holding a schema makes a collection.
Its child sections are items.

- `T` must be a valid name: `invalid-type-name`.
- `T` cannot be structural, reserved, or `author` on the title.
- In an item, `T` cannot be a field name of the parent schema.
- A missing `@T` is `missing-schema`.
- Type names import nothing: `card` and `task` behave the same.
- A schema is space-separated field declarations: `name(type rule rule)`.
- A `?` after the name makes the field optional: `thumb?(image)`.
- A schema that does not parse is `invalid-schema`.
- Field types: `text`, `markdown`, `number`, `boolean`, `link`, `image`.
- Rules: `kebab`, `unique`, `alt`, `width`, `height`.
- Bad types and rules: `unknown-field-type`, `unknown-rule`, `duplicate-rule`.
- A rule on the wrong type is `rule-type-mismatch`.
- Fields named `items`, `layout`, `table`, `list` or `version`: `invalid-field-name`.
- A repeated field is `duplicate-field`.
- Every schema needs `title(text)`, not optional: `missing-title-field`, `invalid-title-field`.
- An item's title field comes from its heading.
- A `desc` field must be `markdown`: `invalid-desc-field`.
- An item's desc is its first body paragraph that has text.
- Every other field comes from the item's property of the same name.
- A required field the item lacks is `missing-field`, on the heading.
- An invalid schema means the section is not a collection.
- `@items` or `@table` at depth 6 is `declaration-at-depth-six`.
- `@table` next to `@items`, `@layout` or `@list` is `conflicting-declarations`.
- Items may nest collections, tables, layouts and lists.
- Content before the first item is allowed. An empty collection is valid.

### Field types

- `text`: the value as written.
- `markdown`: one line of inline Markdown that must contain text.
- `number`: exact decimal, optional `-`, no leading zeros, exponent or units.
- `boolean`: `true` or `false`.
- `link`: exactly one link, inline, reference or autolink, with text.
- `image`: `![alt](src) width(640) height(480)`, both sizes optional, width first.
- A bad value is `invalid-markdown-value`, `invalid-number-value` and so on.
- No rule runs on an invalid value.
- Numbers stay strings in the tree, exactly as written.

### Rules

- `kebab` on `text`: lowercase letters and digits joined by single hyphens.
- Breaking it is `not-kebab-case`.
- `unique` on any type but `markdown`: no two sibling items share a value.
- Breaking it is `duplicate-value`.
- `unique` compares text exactly and numbers by value, so `1` equals `1.00`.
- It compares links by destination and images by `src`.
- `alt`, `width`, `height` on `image`: that attribute must be present.
- Breaking one is `image-attribute-required`.

### Layout

- `@layout: row`, `@layout: column` or `@layout: grid(x, y)`.
- A grid needs exactly one space after the comma.
- Grid sizes are positive, without leading zeros. Otherwise `invalid-layout`.
- Layout arranges direct child sections in source order.
- A grid fills columns left to right, then rows top to bottom.
- More children than `x` times `y` is `grid-overflow`.
- Layout carries no pixels, spacing, colours or fonts.
- Without `@layout`, children form a column.

### Tables

```md
## Tasks
@table: title(text) owner(text) done(boolean)

### Write proposal
@owner: alice
@done: true
```

- `@table: schema` makes child sections rows. Fields become columns, in order.
- A row holds only its cells.
- Structural properties, extra blocks or child sections in a row: `table-row-content`.
- The paragraph that supplies `desc` is allowed.

### Lists

- `@list: check` or `@list: radio`. Anything else is `invalid-list-mode`.
- There is no `bullets` or `numbered` mode. List markers say that.
- The section owns every list in its body, nested ones included.
- Lists in child sections are not owned.
- A list section must own a list: `list-without-lists`.
- Every owned item starts with `[ ]`, `[x]` or `[X]`, then text.
- An item without a marker is `missing-task-state`.
- In `radio`, each list allows one checked item: `multiple-radio-selections`.
- A nested list is its own radio group.
- Outside these sections, `- [ ] text` is literal text.

### References

Link, image, autolink and definition destinations are checked.
So are the ones inside `link`, `image` and `markdown` field values.
Each destination stops at its first failure. Nothing is fetched.

- `https:` must be a valid URI: `invalid-url`.
- `mailto:` is allowed in links only, and must be valid.
- Any other scheme, `http:` included, is `unsupported-scheme`.
- A relative path has no leading `/`, query, fragment, spaces or non-ASCII.
- Write `%20` for a space. Breaking this is `invalid-relative-path`.
- Paths resolve lexically against a root, without following symlinks.
- The root defaults to the file's directory. Tools may pass another.
- A path that climbs above the root is `reference-outside-root`.
- With a file system, the target must exist: `reference-not-found`.
- Without one, the document gets one warning: `reference-check-incomplete`.

### JSON output

- Every input produces `{"document": ..., "diagnostics": [...]}`, valid or not.
- Every node starts with `type`, then `range`.
- All members are always present. Absent values are `null`.
- Numbers are decimal strings. Booleans are JSON booleans.
- A range is `{"start": "0", "end": "5"}`: half-open UTF-8 byte offsets.
- Output is byte-exact `JSON.stringify(output, null, 2)` plus a final LF.
- The tree keeps every CommonMark node, plus sections, properties and fields.
- Value nodes: `text-value`, `markdown-value`, `number-value`, `boolean-value`.
- More value nodes: `type-name`, `schema`, `layout`, `list-mode`, `invalid-value`.
- `image` has exactly `src`, `alt`, `width` and `height`.

### Diagnostics

- A diagnostic has `code`, `severity`, `message`, `range` and `related`.
- `related` points at the first occurrence for duplicates.
- Diagnostics sort by start, end, code, then message.
- There are 53 codes. All are errors but `reference-check-incomplete`.
- A document is valid when it has no errors.
- Only valid documents get HTML. Export tools must refuse invalid ones.

### HTML output

- HTML is unstyled. Every element has a `typemark-<component>` class.
- Document: `article`. Section: `section`. Heading: `h1` to `h6`.
- Data properties: one `dl` of `dt` and `dd` pairs.
- Structural properties render nothing.
- Layouts: `div` with `typemark-row`, `typemark-column` or `typemark-grid`.
- A grid carries `data-columns` and `data-rows`.
- Tables: `table`, `thead`, `tbody`, `tr`, `th` per field, `td` per cell.
- Code blocks: `pre` and `code`, with `data-language` from the info string.
- Task items: a disabled `checkbox` or `radio` input.
- Inline: `em`, `strong`, `u`, `code`, `a`, `img`, `br`.
- Text and attributes escape `&`, `<`, `>` and `"`. Nothing else is touched.

### Conformance

- A conforming tool's JSON and HTML match every fixture byte for byte.
- A fixture is `N.tmd`, `N.json`, and `N.html` when valid.
- Each fixture runs with its own directory as the root.
- `index.json` maps each rule ID to a valid and an invalid fixture.
- v1 has 40 rules, 18 definitions, 53 codes and 230 fixtures.
- The grammar is ABNF with 82 productions and 207 test strings.
- The tree has a JSON Schema. Codes and rules have JSON indexes.
- A Node script checks that all of these agree.

## Architecture

One Rust core does all parsing and validation.
There is no second implementation.
Every other layer is a thin shell around it.
The JSON tree is the contract between tools.

Repository layout of the v1 code:

- `spec/`: the spec, grammar, tree schema, codes, rules and check.
- `tests/conformance/`: fixtures shared by every layer.
- `crates/typemark`: core parser, validator, JSON and HTML output.
- `crates/typemark-cli`: the `typemark` binary.
- `crates/typemark-lsp`: language server, plus root logic shared with the CLI.
- `editors/vscode`: client extension for `.tmd`.
- `crates/typemark-wasm`: WASM build of the core.
- `packages/typemark`: npm package with types, WASM and `npx typemark`.
- `packages/react`, `packages/svelte`: tree to components.
- `.github/`: CI, release and fuzz workflows.

Core:

- Hand-written parser. Its structure follows commonmark.js (BSD-2-Clause).
- No runtime dependencies. `#![forbid(unsafe_code)]`. Builds for `wasm32`.
- Always returns a tree and the full diagnostic list.
- It must never panic. Fuzzing found no panic.
- Every node carries a source range.
- No I/O: file existence comes through a `FileSystem` trait.
- Without a file system, references count as unchecked, never as valid.
- API: `parse(&[u8], &Options) -> Parsed`.
- `Parsed` offers `to_json`, `to_html` (only when valid), `is_valid`, `line_index`.
- A query API in `query.rs` serves editors, so the LSP knows no syntax.

CLI:

- `typemark <check|json|html> [--root DIR | --no-file-system] <FILE|->`.
- Exit 0 when valid, 1 on validation errors, 2 on usage or I/O errors.
- `html` writes nothing for an invalid document. `json` still prints the tree.
- Diagnostics go to stderr as `PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE`.
- Columns count Unicode scalar values.
- One file per run. `-` reads stdin and implies no file system.
- From #9 on, `--version` prints `typemark 0.1.0 (spec 1.0.0-draft)`.

Language server and editor:

- `typemark lsp --stdio`: diagnostics, completion and quick fixes for 11 codes.
- Hand-written framing, no async, no threads. Its one new crate is `serde_json`.
- Incremental sync and position encoding negotiation.
- A completion is offered only if inserting it adds no diagnostic of its kind.
- The VS Code extension has one setting, `typemark.server.path`.
- No TextMate grammar, so no highlighting. It would be a second parser.

WASM and npm:

- The WASM crate has a hand-written C interface, without wasm-bindgen.
- One imported host function answers file existence.
- `unsafe` lives only in `src/ffi.rs`.
- npm API: `parse`, `parseFile`, `html`, `htmlFile`, `isValid`, `TypemarkError`.
- Synchronous. Node 22 or later. A browser entry through an export condition.
- `npx typemark` mirrors the Rust binary. `lsp` exits 2 with a message.
- TypeScript types are generated from the tree schema and the code list.
- No npm runtime dependencies. The `.wasm` file is about 375 KB.

Converters:

- `@typemark/react` (React 19) and `@typemark/svelte` (Svelte 5).
- One component per node type, plus five wrappers.
- A `components` prop overrides any of them, with typed props.
- A document with errors renders nothing unless `renderInvalid` is set.
- Deep trees with overrides throw `TypemarkDepthError` instead of losing content.
- Only printable ASCII `https:`, `mailto:` or relative destinations keep `href`.

Release:

- CI runs on every pull request on Linux, macOS and Windows.
- Releases start only from a `vX.Y.Z` tag on `main`.
- The tag must match all 25 manifest versions and a dated changelog entry.
- Five binary targets, a GitHub release with `SHA256SUMS`.
- Crates publish first, then npm packages.
- Each artefact is then installed on four runners and run on every fixture.
- The spec version is separate from tool versions.

Constraints worth keeping:

- One parser, one tree, one validator for every tool.
- Fixtures are language-neutral, so any layer can be checked against them.
- Parsing stays linear in the input size.
- The core keeps passing the CommonMark spec examples on its Markdown layer.
- Every quick fix clears its diagnostic and adds none.

## Status

None of the v1 code is on `main`.
It was built as seven stacked pull requests, each based on the one below.
All seven were closed without merging.
Each pull request's head contains every step below it.

Fetch one as a local branch:

```sh
git fetch origin pull/8/head:v1-6-converters
```

- #3: `v1-1-spec`
- #4: `v1-2-core`
- #5: `v1-3-cli`
- #6: `v1-4-lsp`
- #7: `v1-5-npm`
- #8: `v1-6-converters`, the newest code.
- #9: `v1-7-release`, one merge behind #8.

Everything ran on macOS only, except the one CI run on #9.

### #3 Spec

- Contains: the spec, ABNF grammar, tree schema, codes, rules and check.
- Contains: 230 fixtures, 96 valid and 134 invalid.
- Check: `npm ci --prefix spec/check && npm run check --prefix spec/check`.
- Verified: the check passes.
- Verified: all 230 fixtures were read against the spec; none were wrong.
- Open: failed three review rounds. Every finding was fixed.
- Open: the last commit, rule citations only, was never re-reviewed.
- Open: the fixtures came from a throwaway script, not kept.
- Open: they were cross-checked against the Rust core in #4.
- Open: the Unicode version is not pinned.
- Open: a stray later `---` can turn the document start into frontmatter.
- Open: no fixture covers the height-64 limit on links and images.

### #4 Core

- Contains: `crates/typemark`, fuzz targets, vendored CommonMark examples.
- Verified: 230 of 230 fixtures byte for byte, JSON and HTML.
- Verified: 652 of 652 CommonMark 0.31.2 examples.
- Verified: fmt, clippy with `-D warnings` and tests pass. Builds on Rust 1.82.
- Verified: the `wasm32` build gives the same output as native.
- Verified: 10 minutes of fuzzing per target, 0 crashes.
- Verified: about 90 adversarial shapes timed at n and 4n, none super-linear.
- Passed review in round 2, after three parser defects were fixed.
- Open: the timing-based linearity test fails on a heavily loaded machine.
- Open: memory is about 190 times the input.
- Open: indented JSON is up to about 200 times the input.
- Open: 50 MB of paragraphs takes 21 s and 9.3 GB.
- Open: no formal BSD notice for the commonmark.js structure.
- Open: CommonMark examples are CC-BY-SA-4.0 test data. Confirm that is fine.
- Open: newer clippy fails `needless_late_init` at `crates/typemark/src/blocks.rs:1054`.

### #5 CLI

- Contains: `crates/typemark-cli`.
- Verified: `json`, `html` and `check` match all 230 fixtures through the binary.
- Verified: every edge case exits 0, 1 or 2 as specified, without panics.
- Passed review in round 2, at f3681a9.
- After that came one merge and a README-only change.
- Open: a closed stdout is not reported, as Rust treats EBADF as success.
- Open: many diagnostics on one long line are quadratic.
- Open: 1.5 MB with 100,000 such diagnostics takes over 60 s.

### #6 LSP and VS Code

- Contains: `crates/typemark-lsp`, `editors/vscode`, the core query API.
- Verified: diagnostics matched on 681 of 681 fixture documents.
- Those cover UTF-8, UTF-16 and UTF-32 positions.
- Verified: 5,400 random incremental edits, 0 mismatches.
- Verified: 545 quick fixes on 935 documents, all correct.
- Verified: completion on 207,467 positions, 0 invalid items offered.
- Open: failed three review rounds. Round 3 found no code defect.
- Open: round 3 failed only on commit 4687440's `style:` subject.
- Open: never run inside VS Code.
- Open: a missing server shows two error messages, not the documented one.
- Open: each failed restart leaks one output channel.
- Open: Windows paths were only reasoned about from the code.
- Open: commits c9b37a5 and 6f18d7a fail `cargo fmt --check` on their own.
- Open: the server does not watch files on disk.

### #7 WASM and npm

- Contains: `crates/typemark-wasm`, `packages/typemark`.
- Verified: 230 of 230 fixtures through WASM, JSON and HTML.
- Verified: `npx typemark` matched the Rust binary on 1,380 runs.
- Verified: the module recovers after every kind of failure, without leaks.
- Open: failed three review rounds. Four findings are not fixed.
- Open 1: `link/../doc.tmd` gets a different default root than the Rust binary.
- Open 2: `minItems: 1` is not in the types, so empty lists type-check.
- Open 3: the schema readers treat `oneOf` as `anyOf`.
- Open 3: they also mistranslate `if` on a non-required member.
- Open 4: "building needs no network" is false with an empty cargo cache.
- Open: the library builds the JSON as one string, so V8 limits size.
- Open: WASM ran 2 to 13 times slower than native.
- Open: never tested on other Node versions, bundlers, browsers or Windows.

### #8 React and Svelte

- Contains: `packages/react`, `packages/svelte`.
- Verified: 97 of 97 valid fixtures match on server, mount and hydration.
- Verified: 133 of 133 invalid fixtures render safely.
- Verified: hostile content never became markup.
- Open: failed two review rounds. The round-2 fixes were never reviewed.
- Open: depth limits are React 160 on every path, Svelte server 450.
- Open: Svelte client allows 80 with components, 400 straight into the DOM.
- Open: each overridden node costs `overrideLevels` levels, default 4.
- Open: so React refuses 8 of 114 single nesting overrides at the limits.
- Open: the Svelte client refuses deep documents with any nesting override.
- Open: only jsdom, never a real browser.
- Open: the React component cannot run as a Server Component.

### #9 Release

- Contains: CI, release and fuzz workflows, `CHANGELOG.md`, `RELEASING.md`.
- Contains: the spec version, `SPEC_VERSION` in Rust and npm.
- Verified: `actionlint` clean, `zizmor` nothing medium or high.
- Verified: every action is pinned by commit SHA.
- Not reviewed. Its done criterion, a tagged release on three systems, is unmet.
- Nothing was tagged or published.
- CI on GitHub, 2 December 2026: spec, VS Code, React, Svelte passed everywhere.
- Also passed: Rust 1.82 build, packaging dry run, both fuzz jobs.
- Also passed: `npm typemark` on Linux and macOS.
- Failed: Rust on all three systems, on the clippy lint above.
- Failed: `npm typemark` on Windows, 3 tests.
- The three: I/O errors, unwritable stdout, and the stale `dist/` guard.

## Open questions and roadmap

### Roadmap (issue 1)

Goal: a clear spec, a Rust CLI, an LSP and an npm package.

Decisions:

- Typemark is a superset of a CommonMark subset.
- Source files use `.tmd`.
- One Rust core does all parsing and validation.
- One JSON serialization: every node has `type` and `range`; numbers are strings.
- `image` has four properties: `src` (required), `alt`, `width`, `height`.
- HTML is unstyled, with a `typemark-{component}` class on every element.
- The npm package wraps WASM and never reimplements parsing.
- React and Svelte converters render the typed tree.
- It also said every operation has one spelling, so bold is `**text**` only.
- Issue 2's direction proposes reversing that. The spec follows it provisionally.

Steps and their done criteria:

- 1 Spec: every rule has a valid and an invalid fixture. Met, see #3.
- 2 Core: all fixtures pass, fuzzing finds no panics. Met, see #4.
- 3 CLI: output matches every fixture's JSON and HTML. Met, see #5.
- 4 LSP: each capability has an integration test. Met, see #6.
- 5 npm: fixtures pass through WASM, types match the schema.
- Fixtures pass. Whether the types match is disputed, see #7.
- 6 Converters: each renders every component.
- Every component renders in both packages, see #8.
- 7 Release: a tagged release passes fixtures on three systems. Not met.

Deferred by the roadmap:

- Lenient reading of `.md` files.
- Exact source-preserving serialization.
- Stable IDs and references, anchors, `#fragment` links.
- Media packaging and version migration.
- Application profiles: page formats, export settings, themes.

Also deferred:

- A browser playground, editors besides VS Code, a formatter.
- Syntax highlighting, for example through semantic tokens.
- Publishing the VS Code extension.

### Markdown features (issue 2)

Issue 2 audits every CommonMark 0.31.2 feature and common extension.
It has 56 feature rows, 5 dependent pairs and 6 undefined behaviours.
The spec numbers them as 67 decisions. None was decided by the owner.
Its direction: remove a few things, such as pipe tables and frontmatter.
Add the typing and layout systems. Keep most of Markdown as it is.
Alternative spellings need not be rejected.
The spec rules on every row provisionally, following that direction.
Rows ruled other than plain keep:

- L2: section headings need text and must not skip levels.
- L8, I17: HTML blocks and inline HTML are `raw-html` errors.
- L11: nothing before the title; a blank line after property blocks.
- I8: links allow only `https:`, `mailto:` and relative paths.
- I13: images allow only `https:` and relative paths.
- I14: image titles are parsed and discarded.
- X1, X2: pipe tables and frontmatter are errors.
- X3: task markers only in `check` and `radio` sections.
- X4 to X7: strikethrough, highlight, bare URLs, footnotes stay text.
- DEP-1: `__x__` is bold, so underline is `++x++`.
- DEP-2: ordered markers stay, so `numbered` and `bullets` modes go.
- DEP-3: check means independent states, radio at most one per list.
- DEP-5: a lone `---` on line one is an error.
- UND-6: UTF-8 only; other encodings and invalid bytes are errors.

Least certain rulings:

- Whether HTML comments count as `raw-html` (L8).
- The blank line after a property block (L11).
- Dropping `@list: numbered` and `bullets` (C6, DEP-2).
- No `http:` and no `#fragment` links (I8), `https:`-only images (I13).
- Discarding image titles instead of rejecting them (I14).
- Task markers outside list sections staying literal (X3).
- `~~x~~` as literal text without a diagnostic (X4).
- Underline spelled `++x++` (DEP-1), and check versus radio (DEP-3).

Rows that depend on each other:

- I5 and underline: if `__x__` is bold, underline needs a new spelling.
- C6 and `@list: numbered`: ordered markers make the mode redundant.
- X3 and `check`/`radio`: free task items make `check` redundant.
- X1 and `@table`: without pipe tables, `@table` is the only table.
- L1 and X2: `---` on line one is frontmatter or a thematic break.

Also to confirm, kept from v0.1 without a row:

- Only `@author` is allowed on the title.
- Non-structural properties render as a `dl`.
- Radio inputs have no `name` attribute.
- `grid(x, y)` still requires exactly one space after the comma.

### Other decisions left open

- #3: accept the citation fix as is, or review it again.
- #6: accept a `style:` commit subject, or reword commit 4687440.
- #7: fix the four findings.
- #7: decide how strictly TypeScript types must mirror JSON Schema.
- #8: accept depth limits with overrides for v1, and their values.
- #8: apply the destination allow-list to trees not made by the core.
- #8: keep peer ranges at `react ^19.3.1` and `svelte ^5.59.2`.
- Core: keep the timing test, or count work instead.
- Core: reduce memory use or the JSON size.
- Core: expose one line and column function.
- The CLI, WASM crate and npm package each repeat that logic now.
- CLI: compute positions in one pass, as the LSP does.
- npm: `typemark` is probably refused, because `type-mark` exists.
- npm: confirm ownership of the `@typemark` scope.
- crates.io: `typemark`, `typemark-lsp` and `typemark-cli` were free on 2 December 2026.
- Release: one-time setup and the first tag are in `RELEASING.md`.

Release choices #9 made, each to confirm:

- Static musl Linux binaries.
- Releases only from commits on `main`.
- One lockstep version for all crates and npm packages.
- First release with tokens, then trusted publishing.
- Fuzzing as a separate, path-filtered workflow, not a required check.
- Whether to add `* text=auto eol=lf` to `.gitattributes`.
- The VS Code extension stays unpublished.

### History

- The v0.1 draft spec is the README at commit 183efa9.
- v0.1 required one spelling for everything and rejected most alternatives.
- An earlier plan targeted TypeScript on Bun. The Rust core replaced it.
