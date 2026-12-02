# @typemark/svelte

Render a [Typemark](https://github.com/feuersteiner/typemark) document as Svelte components. The package takes the `Typemark` object that [`typemark`](../typemark/README.md) returns, the core's typed JSON tree, and renders it as the HTML of spec [section 17](../../spec/typemark.md#17-html-mapping): the same elements, `typemark-{component}` classes, attributes and text as the `typemark html` command, unstyled. Any single component can be replaced. The package parses nothing: every string it renders is already a value in the tree, and it is rendered as text.

```svelte
<!-- Page.svelte -->
<script lang="ts">
  import type { Typemark as Tree } from "typemark";
  import { Typemark } from "@typemark/svelte";
  import Link from "./Link.svelte";

  let { tree }: { tree: Tree } = $props();
</script>

<Typemark typemark={tree} components={{ link: Link }} />
```

```svelte
<!-- Link.svelte: external links get rel="external", the others keep the default -->
<script lang="ts">
  import { defaultComponents, type ComponentProps } from "@typemark/svelte";

  let props: ComponentProps["link"] = $props();
  const Default = defaultComponents.link;
</script>

{#if props.node.destination.startsWith("https:")}
  <a class="typemark-link" href={props.node.destination} rel="external">{@render props.children()}</a>
{:else}
  <Default {...props} />
{/if}
```

The tree comes from `parse` or `parseFile` in `typemark` (on the server, in a `load` function for example), or from the JSON output of `typemark json` parsed with `JSON.parse`.

## API

`<Typemark typemark components? renderInvalid? />` renders a document.

| Prop | Type | |
| --- | --- | --- |
| `typemark` | `Typemark` from `typemark` | The document: `{ document, diagnostics }`. |
| `components` | `Overrides` | Components to use instead of the defaults, by name. A name that is not a component is a type error. |
| `renderInvalid` | `boolean`, default `false` | Whether to render a document with errors (below). |

The package also exports `defaultComponents`, the default component of every name, so that an override can fall back to it, and the types `ComponentName`, `ComponentProps` (the props of each component, by name), `Components`, `Overrides`, `OnlyComponentNames` and `TypemarkProps`. The tree types (`Node`, `Section`, ...) come from `typemark`.

## Components

There is one component for each node type of the tree ([`spec/tree.schema.json`](../../spec/tree.schema.json)), named after it, plus five for the parts of the HTML that are not one node. Each is given `node`, the node it renders, typed; `children`, where it has content, is a snippet of the default rendering of that content with every override applied, rendered with `{@render children()}`. The whitespace between elements belongs to the renderer, so a replaced component changes nothing around it.

| Component | Default rendering | Other props |
| --- | --- | --- |
| `document` | `<article class="typemark-document">` | `children` |
| `section` | `<section class="typemark-section">`: heading, data properties, body blocks, then the child sections, table or layout | `children` |
| `heading` | `<h1 class="typemark-heading">` to `<h6>` | `children` |
| `paragraph` | `<p class="typemark-paragraph">`, or only its content in a tight list; a task item's input comes first in its content | `tight`, `children` |
| `thematic-break` | `<hr class="typemark-thematic-break">` | |
| `block-quote` | `<blockquote class="typemark-block-quote">` | `children` |
| `list` | `<ul class="typemark-list">`, or `<ol class="typemark-list">` with `start` when it is not 1 | `children` |
| `list-item` | `<li class="typemark-list-item">` | `list`, `children` |
| `code-block` | `<pre class="typemark-code-block" data-language><code class="typemark-code-block-content">` | |
| `definition` | nothing | |
| `text` | the text | |
| `soft-break` | a line feed | |
| `hard-break` | `<br class="typemark-hard-break">` and a line feed | |
| `code` | `<code class="typemark-code">` | |
| `italic`, `bold`, `underline` | `<em class="typemark-italic">`, `<strong class="typemark-bold">`, `<u class="typemark-underline">` | `children` |
| `link` | `<a class="typemark-link" href title>` | `rejected`, `children` |
| `image` | `<img class="typemark-image" src alt width height>` | `rejected` |
| `property` | a data property: `<dt class="typemark-property-name">` and `<dd class="typemark-property-value">` | `children` (the value) |
| `text-value`, `number-value`, `boolean-value` | the value as text | |
| `markdown-value` | its inline content | `children` |
| `layout` | `<div class="typemark-row">`, `typemark-column`, or `typemark-grid` with `data-columns` and `data-rows`, around the child sections | `section`, `children` |
| `field-declaration` | a table's column header, `<th class="typemark-table-header">` | |
| `field` | a row's field, inside its cell: its value | `children` (the value) |
| `type-name`, `schema`, `list-mode` | nothing; a section's `@items`, schema, `@table` schema and `@list`, rendered right after its heading | `property` |
| `frontmatter`, `html-block`, `html-inline`, `invalid-value` | their source text, as text; these only occur in documents with errors | |
| `properties` | `<dl class="typemark-properties">` around a section's data properties | `section`, `properties`, `children` |
| `table` | `<table class="typemark-table">` with `<thead class="typemark-table-head">` and `<tbody class="typemark-table-body">` | `section`, `schema`, `header` (a snippet of the column headers), `children` (the rows) |
| `table-row` | `<tr class="typemark-table-row">` for a row section | `node` (the row), `schema`, `children` (the cells) |
| `table-cell` | `<td class="typemark-table-cell">` | `declaration`, `field` (or `null`), `children` |
| `task` | `<input class="typemark-task" type="checkbox" disabled>` (or `type="radio"`), `checked` when checked, then a space | `node` (the item), `list` |

The renderer looks the components up once, when it is created, and calls them directly: every level of nesting costs stack depth when Svelte builds the DOM, and documents may nest 64 levels deep. When `components` changes, the renderer is created again; when `typemark` changes, the rendering is updated in place.

## Documents with errors

Only valid documents have HTML, and tools that publish must refuse invalid ones (spec section 16), so by default a document with an error (a diagnostic of severity `error`) renders nothing. Warnings do not count. Check `typemark.diagnostics` to show them instead.

With `renderInvalid`, the tree the core recovered is rendered anyway, for previews and editors. Rendering is total: every tree of the conformance fixtures, valid or not, renders without throwing. Nothing in it becomes markup: rejected raw HTML, rejected frontmatter and invalid values are shown as their source text, escaped like all text, and a link or image whose destination the core rejected (a REF-1 to REF-4 error on it, or on the definition it uses) has no `href` or `src`; its component is given `rejected: true`. Svelte, unlike React, does not neutralize `javascript:` URLs itself, so this is what keeps such a link out of an invalid document's rendering.

## Output

With no overrides, the output is the core's HTML for the document. The tests check this for every valid conformance fixture, through `svelte/server`, and through `mount` and `hydrate` with the components compiled for the browser, in a headless DOM. Svelte's server output differs from the `typemark html` command's in ways an HTML parser reads as the same DOM: it marks blocks with comments (`<!--[-->`, `<!--]-->`, `<!---->`) for hydration, escapes only `&`, `<` and, in attributes, `"`, and leaves no space before `/>`.

The table component writes `<table>`, `<thead>`, `<tbody>` and `<tr>` with `<svelte:element>`, because the HTML mapping puts a line feed directly inside them and Svelte's compiler rejects text written directly inside these elements. The task input uses `defaultChecked`, so that the client renders the `checked` attribute that the HTML has, as the server does.

## Requirements

Svelte 5 (`svelte` is a peer dependency, `^5.0.0`): the components use runes and snippets. The package ships its components as `.svelte` files, as Svelte libraries do, built with `svelte-package`, with a `svelte` export condition and declarations; their scripts are TypeScript, which Svelte 5 compiles itself. `typemark` (`^0.1.0`) is a peer dependency for its types only: this package never imports it at run time, so the WebAssembly core is loaded only where `parse` is called. There are no other dependencies.

## Building from source

The tree types come from [`packages/typemark`](../typemark/README.md), which must be built first (it needs Rust and the `wasm32-unknown-unknown` target). Then, from this directory, with Node.js 22.18 or later (the tests are TypeScript that Node.js runs directly):

```sh
npm ci
npm run build   # dist/, with svelte-package
npm run check   # svelte-check the sources and the tests (strict)
npm test        # build, then run the tests
```

The tests import the built package and compile its `.svelte` files with the Svelte compiler as they load (`test/svelte-loader.ts`), for the server, and for the browser in a second run with `--conditions=browser`. They read the fixtures of [`tests/conformance`](../../tests/conformance/README.md) by path. Each valid fixture's output is compared with its expected HTML byte for byte, and otherwise after parsing both with jsdom's HTML parser into a canonical tree that ignores only escaping, void element syntax, attribute order, comments, empty text nodes and the split of adjacent text nodes (see `test/support.ts`); a test shows that this comparison still fails on any difference in elements, classes, attributes, text or structure. Other tests override each component in turn, render every invalid fixture, run svelte-check on consumer files that use the built declarations, and check what `npm pack` would publish. `dist/` and `build/` are build output and stay out of Git.
