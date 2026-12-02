# typemark-lsp

The Typemark language server: diagnostics, completion and quick fixes for Typemark (`.tmd`) documents over the [Language Server Protocol](https://microsoft.github.io/language-server-protocol/) 3.17. The `typemark lsp` command of [`typemark-cli`](../typemark-cli) runs it on standard input and output; [`editors/vscode`](../../editors/vscode) is a client for it.

All syntax knowledge comes from the [`typemark`](../typemark) core. Diagnostics are the core's; completion and quick fixes read the core's tree and its editor queries (`Document::sections_at`, `Property::name_range`, `schema_outline`). The server never tokenizes Typemark source itself.

```rust
// What `typemark lsp` does:
let exit = typemark_lsp::serve(std::io::stdin().lock(), std::io::stdout().lock())?;
std::process::exit(exit.code().into());
```

The crate also holds the reference root logic (`typemark_lsp::root`, spec REF-3) that `typemark check`, `json` and `html` use, so the command and the server resolve roots the same way.

## Protocol

| Capability | Value |
| --- | --- |
| `positionEncoding` | The first of the client's `general.positionEncodings` among `utf-8`, `utf-16` and `utf-32`; `utf-16` by default |
| `textDocumentSync` | `openClose`, incremental changes (`change: 2`); a change without a range replaces the whole text |
| `completionProvider` | Trigger characters `@`, `:`, `(` and space |
| `codeActionProvider` | Kind `quickfix`, when the client supports code action literals |
| `workspace.workspaceFolders` | Supported, with change notifications |

The server is single-threaded and synchronous, with no dependency other than the core and `serde_json`.

- **Lifecycle.** Requests before `initialize` get `ServerNotInitialized` (-32002), requests after `shutdown` `InvalidRequest`, unknown methods `MethodNotFound`, and invalid parameters `InvalidParams`. Notifications before `initialize` and after `shutdown` are ignored, except `exit`.
- **Robustness.** Invalid JSON gets a `ParseError` response and anything that is not a request or notification an `InvalidRequest` response; the server goes on. Problems with a notification's parameters are reported with `window/logMessage`. A handler that panics answers `InternalError` instead of stopping the server.
- **Exit status.** 0 after `shutdown` then `exit` (or the end of the input after `shutdown`); 1 for `exit`, or the end of the input, without `shutdown`, as the protocol requires; 2 (from `typemark lsp`) when the input or output fails or the input is not framed with a `Content-Length` header, since the stream cannot be read after that.

## Documents

A document is Typemark when its `file:` URI ends in `.tmd`; a document without a path (such as `untitled:`) is Typemark when its language id is `typemark`. Other documents are ignored.

Diagnostics are published for every open Typemark document on open and on every change, with the document's version, and cleared on close. Each has the core's code as `code`, `source` `typemark`, severity 1 (error) or 2 (warning), the core's message, and, for duplicates when the client supports it, the first occurrence as related information. Ranges are the core's byte ranges converted to the negotiated encoding; the editor's text differs from the core's source text only by a leading U+FEFF, which the core removes, and U+0000, which it replaces with U+FFFD (ENC-1, ENC-2), and both are accounted for.

References are checked against a root (REF-3): for a `file:` document, the innermost workspace folder that contains it, or its own directory when none does, with the real file system, read again on every change. A document without a path is parsed without a file system, so it gets the core's `reference-check-incomplete` warning when it has relative references (REF-4). Changing workspace folders checks every open document again. Files created or deleted on disk are seen at the document's next change.

## Completion

Completion is offered only in property blocks, where every item is valid in its position:

| Position | Offered |
| --- | --- |
| The name of a property line, after `@` | Property names the section's role accepts and the section does not use yet: `author` in the document role; the governing schema's declared fields for items and rows, except `title` and `desc` (they come from the heading and the body); the structural names `items`, `layout`, `table`, `list`, except in rows (TBL-1), without `items` and `table` at depth 6 (SCH-6), and without `table` next to `items`, `layout` or `list` or those next to `table` (SCH-7); and the schema property named by a valid `@items` when it is missing |
| The value of `@layout` | `row`, `column`, `grid(x, y)` (a snippet when the client supports snippets) (LAY-1) |
| The value of `@list` | `check`, `radio` (LST-1) |
| The value of a field declared `boolean` | `true`, `false` (FLD-3) |
| The first identifier in a schema declaration's parentheses | The six field types; only `text` for `title` and only `markdown` for `desc` (SCH-3, SCH-4) |
| A later identifier in the parentheses | The rules that apply to the field type and are not listed yet; none for `desc` (section 9) |
| Where a schema declaration can start | `title(text)` when the schema has none, `desc(markdown)` and `desc?(markdown)` when it has no `desc` |

Schema positions are the value of `@table` and of a collection's schema property. Property-shaped lines outside a property block (PROP-1), paragraphs, headings, other values, and structural values in rows get no completion. A value inserted right after the colon gets the space the property line needs.

## Quick fixes

A quick fix is one edit, tied to its diagnostic. Before a fix is offered, the server applies it to a copy of the text and parses the copy: the fix is offered only if its diagnostic disappears and no other diagnostic appears. No fix rewrites a spelling the spec accepts.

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
| `invalid-desc-field` | Make the field type `markdown`; `?` and rules stay |
| `missing-field` | Add `@name: value` to the item's property block (with a blank line after it when the next line is not blank), with a placeholder value: the field name for `text` and `markdown`, `0` for `number`, `false` for `boolean`. None for `link` and `image` (no destination can be chosen without inventing one) or for `desc` (it comes from a paragraph) |
| `missing-task-state` | Insert `[ ] ` before the item's text, when its first block is a paragraph |

Every other code deliberately has no quick fix, because no single edit is clearly the intended one: the fix would have to invent content (`missing-title`, `empty-heading`, a link or image value), choose between edits (`duplicate-title`, `heading-level-skipped`, `duplicate-property`, `duplicate-field`, `duplicate-value`, `undeclared-field`, `conflicting-declarations`, `declaration-at-depth-six`, `rule-type-mismatch`, `list-without-lists`, `multiple-radio-selections`, `grid-overflow`, `table-row-content`), guess a correction (`unknown-document-property`, `reserved-property`, `invalid-type-name`, `invalid-schema`, `unknown-field-type`, `unknown-rule`, `invalid-field-name`, every `invalid-*-value`, `invalid-layout`, `invalid-list-mode`, `not-kebab-case`, `image-attribute-required`, `unsupported-scheme`, `invalid-url`, `invalid-relative-path`, `reference-outside-root`, `reference-not-found`), or convert rejected constructs (`frontmatter`, `raw-html`, `pipe-table`). `invalid-utf8` and `unsupported-encoding` cannot occur in an editor's text, and `reference-check-incomplete` goes away by saving the document. `typemark_lsp::QUICK_FIXES` lists the codes with a fix.

## Checks

From the repository root:

```sh
cargo test -p typemark-lsp              # framing, positions, URIs
cargo test -p typemark-cli --test cli lsp  # the protocol through the built `typemark lsp`
```

The second runs one test module per capability (lifecycle, diagnostics, completion, quick fixes, the command): it spawns `typemark lsp`, speaks the protocol over its standard input and output, runs every conformance fixture through it, and applies every quick fix it offers for them.
