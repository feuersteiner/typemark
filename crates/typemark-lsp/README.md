# typemark-lsp

The Typemark language server: diagnostics, completion and quick fixes for Typemark (`.tmd`) documents over the [Language Server Protocol](https://microsoft.github.io/language-server-protocol/). The `typemark lsp` command of [`typemark-cli`](../typemark-cli) runs it on standard input and output; [`editors/vscode`](../../editors/vscode) is a client for it.

All syntax knowledge comes from the [`typemark`](../typemark) core. Diagnostics are the core's; completion and quick fixes read the core's tree and its editor queries (`Document::sections_at`, `Property::name_range`, `schema_outline`), and every completion item and quick fix is checked by parsing with the core. The only things the server reads from text itself are listed under "Text handling that is not syntax".

`typemark_lsp::serve` runs the server on any message stream and returns how it stopped; `typemark lsp` calls it with standard input and output.

The crate also holds the reference root logic (`typemark_lsp::root`, spec REF-3) that `typemark check`, `json` and `html` use, so the command and the server resolve roots the same way.

## Protocol

| Capability | Value |
| --- | --- |
| `positionEncoding` | The first of the client's `general.positionEncodings` among `utf-8`, `utf-16` and `utf-32`; `utf-16` by default |
| `textDocumentSync` | `openClose`, incremental changes (`change: 2`); a change without a range replaces the whole text |
| `completionProvider` | Trigger characters `@`, `:`, `(` and space |
| `codeActionProvider` | Kind `quickfix`, when the client supports code action literals |
| `workspace.workspaceFolders` | Supported, with change notifications |

The server depends only on the core and `serde_json`.

- **Lifecycle.** Requests before `initialize` get `ServerNotInitialized` (-32002), requests after `shutdown` `InvalidRequest`, unknown methods `MethodNotFound`, and invalid parameters `InvalidParams`. Notifications before `initialize` and after `shutdown` are ignored, except `exit`.
- **Robustness.** Invalid JSON gets a `ParseError` response, anything that is not a request, a notification or a response an `InvalidRequest` response, and a response (the server sends no requests) is ignored; the server goes on. Problems with a notification's parameters are reported with `window/logMessage`. A `Content-Length` above 256 MiB is a framing error, and content is read as it arrives. A handler that panics answers `InternalError` with the panic's message (a request) or logs it (a notification), and the server goes on; a unit test drives this through a method that exists only in the crate's test build.
- **Exit status.** 0 after `shutdown` then `exit` (or the end of the input after `shutdown`); 1 for `exit`, or the end of the input, without `shutdown`, as the protocol requires; 2 (from `typemark lsp`) when the output fails or the input is not framed with a `Content-Length` header, since the stream cannot be read after that.

## Documents

A document is Typemark when its `file:` URI ends in `.tmd` (compared with case, so `NOTES.TMD` is not one); a document without a path (such as `untitled:`) is Typemark when its language id is `typemark`. Other documents are ignored.

Diagnostics are published for every open Typemark document on open and on every change, with the document's version, and cleared on close. Each has the core's code as `code`, `source` `typemark`, severity 1 (error) or 2 (warning), the core's message, and, for duplicates when the client supports it, the first occurrence as related information. Ranges are the core's byte ranges converted to the negotiated encoding; the editor's text differs from the core's source text only by a leading U+FEFF, which the core removes, and U+0000, which it replaces with U+FFFD (ENC-1, ENC-2), and both are accounted for.

A `didChange` notification's changes are applied in order. If one of them cannot be applied (it has no text, or its range cannot be read or ends before it starts), none of them is applied: the server cannot know the client's text any more, so it stops tracking the document, clears its diagnostics, and logs that the document must be reopened. It never goes on with text that differs from the client's.

A `file:` URI has a path when its escapes are `%` and two hexadecimal digits, the decoded path is UTF-8 without U+0000, no segment contains an escaped separator (`%2F`, and on Windows `%5C`, which no file name can contain), and its authority is empty or `localhost`. Another authority is a network share: a UNC path (`\\server\share\...`) on Windows, no path elsewhere. A URI without a path is checked like an untitled document.

References are checked against a root (REF-3): for a `file:` document, the innermost workspace folder that contains it, or its own directory when none does, where containment is decided by the same root logic as `typemark check --root` (lexically, then with symbolic links resolved), with the real file system, read again on every change. A document without a path is parsed without a file system, so it gets the core's `reference-check-incomplete` warning when it has relative references (REF-4). Changing workspace folders checks every open document again. Files created or deleted on disk are seen at the document's next change.

## Completion

Completion is offered only on property lines, at these positions, and only items that are valid in their position (defined below):

| Position | Candidates |
| --- | --- |
| The name of a property line, after `@` | Property names the section's role accepts and the section does not use yet: `author` in the document role; the governing schema's declared fields for items and rows, except `title` and `desc` (they come from the heading and the body); the structural names `items`, `layout`, `table`, `list`, except in rows (TBL-1), without `items` and `table` at depth 6 (SCH-6), and without `table` next to `items`, `layout` or `list` or those next to `table` (SCH-7); and the schema property named by a valid `@items` when it is missing |
| The value of `@layout` | `row`, `column`, `grid(x, y)` (a snippet when the client supports snippets, otherwise `grid(2, 2)`) (LAY-1) |
| The value of `@list` | `check`, `radio` (LST-1) |
| The value of a field declared `boolean` | `true`, `false` (FLD-3) |
| The field type: directly after a schema declaration's `(` | The six field types; only `text` for `title` and only `markdown` for `desc` (SCH-3, SCH-4) |
| A rule: after whitespace that follows an identifier in the parentheses | The rules that apply to the field type and are not listed yet; none for `desc` (section 9) |
| Where a schema declaration can start | `title(text)` when the schema has none, `desc(markdown)` and `desc?(markdown)` when it has no `desc` |

Schema positions are the value of `@table` and of a collection's schema property, outside rows. Property-shaped lines outside a property block (PROP-1), paragraphs, headings and any other position get no completion. A value inserted right after the colon gets the space the property line needs.

**Valid in its position.** Every candidate is checked before it is offered: the server inserts it into a copy of the text, finishes what it leaves unfinished, parses the copy, and offers the item only if the property line it went into shows no more diagnostics of the item's class than it did before. The copy is an excerpt: the heading and property block of the line's section and of each section that contains it, which decide the line's role, governing schema, depth and neighbouring properties, so a check costs time in the excerpt's size, not the document's. Finishing means: a property name on a line that has no value yet is judged with the value `x` (a name is judged with the value already written otherwise); a field type or rule in a declaration that has no `)` yet is judged with `)` closing it at the end of the line. The classes:

| Item | Codes it must not add to its line |
| --- | --- |
| Every item | `invalid-property`, `duplicate-property`, `reserved-property`, `unknown-document-property`, `undeclared-field`, `table-row-content`, `declaration-at-depth-six`, `conflicting-declarations` |
| A value | `invalid-layout`, `invalid-list-mode`, `invalid-boolean-value` |
| A field type, rule or declaration | `invalid-schema`, `unknown-field-type`, `unknown-rule`, `duplicate-rule`, `rule-type-mismatch`, `duplicate-field`, `invalid-field-name`, `invalid-title-field`, `invalid-desc-field` |

The first row applies to all items and the other rows add to it, so a property name is judged by the first row only, a value by the first two, and a schema item by the first and the last. Consequences:

- No field type or rule is offered in a declaration whose name is already an error (no name, a reserved name such as `items` or `version`, a name declared earlier, an optional `title`), where a rule written after the position does not apply to the type, after whitespace that follows `(`, or where whitespace and `)` follow (SCH-2 allows neither).
- No value is offered for a property that its line cannot hold: next to `@table` (SCH-7), a repeated property, or a structural property in a row.
- A diagnostic the line already had but hid behind a syntax error counts as added when an item lets it show: in `title(text) x(text) y() x(text)`, no field type is offered for `y`, because completing `y` lets the repeated `x` show as `duplicate-field`.
- A property name is judged with the value already written after it left out of the classes: `@|author: Alice` offers `layout`, and the line then shows `invalid-layout` for `Alice`, which the author changes next.

The check does not cover what an item leads to elsewhere, which is the author's next step rather than an error of the line: `@list` and its values give `list-without-lists` until the section has a list, and `radio` or `check` over existing items can give `multiple-radio-selections` or `missing-task-state`; `grid(2, 2)` gives `grid-overflow` over more than four child sections; `table` makes the child sections rows, which can give `table-row-content`, `missing-field` and `undeclared-field` on their lines; `items` gives `missing-schema` until its schema property exists; and a schema that gains `desc(markdown)` alone still lacks `title` (`missing-title-field`).

At most 64 candidates are checked per request (a schema with more fields than that offers only those of the first 64 that pass). A unit test applies the same definition, written separately and on the whole document, at more than 40,000 positions, and requires the server to offer exactly the candidates it accepts: every offset of every property line of every UTF-8 conformance fixture, as written and typed up to the offset; a new property line at the end of every property block of every fixture; and every declaration shape of the fixtures' schemas rewritten into each kind of name, type and rule error, with the cursor before, inside and after every token, with and without its `)`. A second test shows that without the server's check the same positions yield items the definition rejects.

## Quick fixes

A quick fix is one edit, tied to its diagnostic. Before a fix is offered, the server applies it to a copy of the text and parses the copy: the fix is offered only if its diagnostic disappears and no other diagnostic appears. No fix rewrites a spelling the spec accepts. Because each check parses the document, at most 16 fixes are checked per `textDocument/codeAction` request (editors ask for the diagnostics at the cursor or the selection); past that, the request offers no more fixes.

| Code | Fix |
| --- | --- |
| `content-before-title` | Remove the content before the title, only when it is blank lines |
| `misplaced-property` | Escape the `@` as `\@`, as the message suggests |
| `blank-line-required` | Insert a blank line, with the text's own line ending |
| `invalid-property` | Insert a space after the colon, when that is all the line lacks |
| `missing-schema` | Add `@T: title(text)` to the property block, the smallest valid schema |
| `duplicate-rule` | Remove the repeated rule |
| `missing-title-field` | Insert `title(text)` at the start of the schema |
| `invalid-title-field` | Remove `?` and make the field type `text`; rules stay |
| `invalid-desc-field` | Make the field type `markdown`; `?` stays. Not offered when the declaration has rules, since no rule applies to `markdown` |
| `missing-field` | Add `@name: value` to the item's property block (with a blank line after it when the next line is not blank), with a placeholder value: the field name for `text` and `markdown`, `0` for `number`, `false` for `boolean`. None for `link` and `image` (no destination can be chosen without inventing one) or for `desc` (it comes from a paragraph) |
| `missing-task-state` | Insert `[ ] ` before the item's text, when its first block is a paragraph |

Every other code deliberately has no quick fix, because no single edit is clearly the intended one: the fix would have to invent content (`missing-title`, `empty-heading`, a link or image value), choose between edits (`duplicate-title`, `heading-level-skipped`, `duplicate-property`, `duplicate-field`, `duplicate-value`, `undeclared-field`, `conflicting-declarations`, `declaration-at-depth-six`, `rule-type-mismatch`, `list-without-lists`, `multiple-radio-selections`, `grid-overflow`, `table-row-content`), guess a correction (`unknown-document-property`, `reserved-property`, `invalid-type-name`, `invalid-schema`, `unknown-field-type`, `unknown-rule`, `invalid-field-name`, every `invalid-*-value`, `invalid-layout`, `invalid-list-mode`, `not-kebab-case`, `image-attribute-required`, `unsupported-scheme`, `invalid-url`, `invalid-relative-path`, `reference-outside-root`, `reference-not-found`), or convert rejected constructs (`frontmatter`, `raw-html`, `pipe-table`). `invalid-utf8` and `unsupported-encoding` need bytes that are not UTF-8, which an editor's text, sent as JSON, cannot hold; and `reference-check-incomplete` goes away once the document is saved as a `.tmd` file. `typemark_lsp::QUICK_FIXES` lists the codes with a fix.

## Text handling that is not syntax

A few things the server reads from text are not Typemark syntax:

- Lines end at LF, CR or CRLF, as the protocol defines them. The server keeps its own line index rather than the core's `LineIndex` because it counts columns in UTF-8, UTF-16 or UTF-32 and converts all of a document's diagnostics in one pass; a unit test checks that the two agree in UTF-16 on every offset and position of every fixture.
- The editor's text differs from the core's source text only where the core decodes input (a leading U+FEFF is removed and U+0000 becomes U+FFFD, ENC-1 and ENC-2), and positions account for that.
- Quick fixes keep the text's own line endings and look for blank lines (lines of spaces and tabs, as spec 1.2 defines them) to keep a property block followed by one; validity checks finish a line by appending `x` or `)` at its end.

Everything about Typemark constructs comes from the core.

## Checks

From the repository root:

```sh
cargo test -p typemark-lsp              # framing, positions, URIs, completion validity, the panic guard
cargo test -p typemark-cli --test cli lsp  # the protocol through the built `typemark lsp`
```

The second runs one test module per capability (lifecycle, diagnostics, completion, quick fixes, the command): it spawns `typemark lsp`, speaks the protocol over its standard input and output, runs every conformance fixture through it, and applies every quick fix it offers for them.
