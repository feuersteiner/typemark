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

The package also exports `defaultComponents`, the default component of every name, so that an override can fall back to it (an override that is the default component itself counts as no override); `renderDepth`, `OVERRIDE_LEVELS`, `CLIENT_DEPTH_LIMIT`, `DIRECT_DEPTH_LIMIT`, `SERVER_DEPTH_LIMIT` and `TypemarkDepthError` (see "Depth limits"); and the types `ComponentName`, `ComponentProps` (the props of each component, by name), `Components`, `Overrides`, `OnlyComponentNames` and `TypemarkProps`. The tree types (`Node`, `Section`, ...) come from `typemark`.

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

The renderer looks the components up once, when it is created, and calls them directly (see "Depth limits" below). When `components` changes, the renderer is created again; when `typemark` changes, the rendering is updated in place (the same `<article>` element stays), including from a valid document to one with errors, which renders nothing, and back.

## Documents with errors

Only valid documents have HTML, and tools that publish must refuse invalid ones (spec section 16), so by default a document with an error (a diagnostic of severity `error`) renders nothing. Warnings do not count. Check `typemark.diagnostics` to show them instead.

With `renderInvalid`, the tree the core recovered is rendered anyway, for previews and editors. Every tree of the conformance fixtures, valid or not, renders without throwing. Nothing in it becomes markup: rejected raw HTML, rejected frontmatter and invalid values are shown as their source text, escaped like all text, and a link or image whose destination the core rejected (a REF-1 to REF-4 error on it, or on the definition it uses) has no `href` or `src`; its component is given `rejected: true`.

Whether a destination is valid is the core's verdict, and it reaches the renderer through the diagnostics. A tree that the core did not produce may have none, so the renderer also leaves out the `href` or `src` (and gives `rejected: true`) of any link or image whose destination starts with a scheme that REF-1 does not allow: links may use `https` and `mailto`, images `https`, compared without case, and a destination without a scheme (a relative path) is kept. This checks only the scheme, as spec/grammar.abnf's `scheme-prefix` defines it; it does not validate destinations. Svelte itself does not neutralize `javascript:` URLs; the React package does the same check.

## Output

With no overrides, the output is the core's HTML for the document. The tests check this for every valid conformance fixture, through `svelte/server`, and through `mount` and `hydrate` with the components compiled for the browser, in a headless DOM. Where the bytes differ, they differ only in ways an HTML parser reads as the same DOM, and each way is a named rule of the comparison (below).

Four behaviours to know about, each checked by a test:

- **Serialization.** Svelte's server output marks blocks and components with comments (`<!--[-->`, `<!--]-->`, `<!---->`, ...) for hydration, so it is never byte for byte the `typemark html` output. It escapes only `&` and `<` in text and `&`, `"` and `<` in attributes, and ends void elements with `/>` without a space.
- **Tables.** The table component writes `<table>`, `<thead>`, `<tbody>` and `<tr>` with `<svelte:element>`, because the HTML mapping puts a line feed directly inside each of them and Svelte's compiler rejects text written directly inside these elements (`node_invalid_placement`). The elements and the line feeds are the same, on the server and on the client.
- **Task inputs.** The task input sets `defaultChecked`, not `checked`. Svelte's client sets `checked={...}` as the input's `checked` property only, so a mounted task input would have no `checked` attribute while the server's HTML (and the spec's) has `checked=""`; `defaultChecked` sets the attribute, so mounting builds the same DOM as the server. Checkedness is the same either way.
- **Deep documents.** Svelte's renderers use stack in proportion to the nesting, and throw a `RangeError` part way when they run out. See "Depth limits" below.

## Depth limits

`renderDepth(document, overridden)` measures how deeply a document nests as the renderer builds it: the greatest number, on any path from the document to a leaf, of elements the default components write (`<article>`, `<section>`, a layout's `<div>`, `<blockquote>`, `<ul>` and `<li>`, `<p>`, `<em>`, `<a>`, `<img>`, ...), plus `OVERRIDE_LEVELS` (2) for each node on the path whose component is overridden: an override is assumed to add at most a component and the default component it renders. The deepest document the core produces (sections 6 deep, each arranged by a layout, then 64 nested block quotes around a paragraph with 63 nested spans around an image) measures 141.

| Renderer | Limit | Deeper documents |
| --- | --- | --- |
| Server (`svelte/server`) | `SERVER_DEPTH_LIMIT`, 400 | throw a `TypemarkDepthError` |
| Client (`mount`, `hydrate`), with the components | `CLIENT_DEPTH_LIMIT`, 90 | without overrides: written into the DOM directly; with an override: throw a `TypemarkDepthError` |
| Client, written into the DOM directly | `DIRECT_DEPTH_LIMIT`, 400 | throw a `TypemarkDepthError` |

A `TypemarkDepthError` (with `depth`, `limit` and `renderer`) is thrown before anything is rendered. Written into the DOM directly means the same elements, attributes and text as the default components write, created with `document.createElement`, `setAttribute` and text nodes by the renderer itself rather than by Svelte; hydrating such a document replaces the server's nodes with the same DOM instead of keeping them. To keep the stack each level takes small, the components are looked up once and called directly, and where the component of a nesting node (paragraph, block quote, list and list item, italic, bold, underline, link) is the default one, the renderer writes its element itself instead of calling it.

The limits come from measurements in fresh Node.js 22 processes, whose first render takes the most stack, with the components compiled in development mode, Svelte's development runtime and the default stack. The cold tests (`test/cold.test.ts`) render every case in a fresh process, the same way: every valid fixture with no overrides and with every component overridden; the conformance fixtures at the core's nesting limits, the review's document (sections 1 to 6 around 64 block quotes around 63 spans), the deepest document the core produces, and a tree with every limit at once, each with no overrides, with each nesting component overridden alone, with all of them, and with every component, both by overrides that render the default component and by overrides that write their element themselves; and documents just within and just past each limit. Each render is either exactly the expected HTML or, exactly where the table above says so, a `TypemarkDepthError`; no render loses content or crashes. Without overrides, every document the core produces renders on the server and on the client. With overrides, every conformance fixture renders on the server with any one nesting component or every component overridden, and the deepest documents the core produces render on the server with any one nesting component overridden but are refused with all of them. On the client, Svelte cannot build deep documents with components: the conformance fixtures at the core's nesting limits are refused when an override of a component on their deepest path (or of every component) takes their depth past 90, and the deepest documents the core produces are refused with any nesting component overridden. The cold test prints the table.

## Requirements

Svelte 5.59.2 or a later 5.x (`svelte` is a peer dependency, `^5.59.2`, the version the tests run on): the components use runes, snippets, attachments and `defaultChecked`. The package ships its components as `.svelte` files, as Svelte libraries do, built with `svelte-package`, with a `svelte` export condition and declarations; their scripts are TypeScript, which Svelte 5 compiles itself. `typemark` (`^0.1.0`) is a peer dependency for its types only: this package never imports it at run time, so the WebAssembly core is loaded only where `parse` is called. There are no other dependencies.

## Building from source

The tree types come from [`packages/typemark`](../typemark/README.md), which must be built first (it needs Rust and the `wasm32-unknown-unknown` target). Then, from this directory, with Node.js 22.18 or later (the tests are TypeScript that Node.js runs directly):

```sh
npm ci
npm run build   # dist/, with svelte-package
npm run check   # svelte-check the sources and the tests (strict)
npm test        # build, then run the tests
```

The tests import the built package and compile its `.svelte` files with the Svelte compiler as they load (`test/svelte-loader.ts`): for the server in production mode, then for the server in development mode with `--conditions=development` (Svelte's development runtime, which a development build needs), then for the browser in development mode with `--conditions=browser --conditions=development`. They read the fixtures of [`tests/conformance`](../../tests/conformance/README.md) by path. Each valid fixture's output is compared with its expected HTML (`test/html-compare.ts`): both are parsed with jsdom's HTML parser, and the comparison allows only these rules, reporting how many fixtures needed each:

| Rule | Allows | Fixtures that need it (of 97) |
| --- | --- | --- |
| `comments` | comments: Svelte's hydration markers | 97 (server, mounted and hydrated DOM) |
| `text-split` | adjacent text nodes, joined (the markers split text) | 14 (server, mounted and hydrated DOM) |
| `escaping` | another escaping of the same character (`>` and `"` in text) | 4 (server) |
| `void-syntax` | `/>` instead of ` />` on a void element | 17 (server) |
| `attribute-order` | the same attributes in another order | 3 (mounted DOM) |
| `empty-text` | text nodes whose text is the empty string, which Svelte's client keeps as anchors; the HTML parser never makes one | 97 (mounted and hydrated DOM) |

Everything else is compared exactly, including every character of every text node: the line feeds between block elements are whitespace-only text nodes, and each must match, as must the text of code blocks. The comparison also checks that it models Svelte's serializer and the spec's exactly, so a fixture that needed no rule would be identical byte for byte; with the hydration markers, none is. Tests show, for each rule, that the nearest real difference still fails, and that removing or replacing any single line feed of any fixture's HTML fails. Other tests override each component in turn, render every invalid fixture and trees that the core did not produce, render cold (above), update the props of a mounted renderer, run svelte-check on consumer files that use the built declarations, and check what `npm pack` would publish. `dist/` and `build/` are build output and stay out of Git.
