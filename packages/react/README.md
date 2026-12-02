# @typemark/react

Render a [Typemark](https://github.com/feuersteiner/typemark) document as React components. The package takes the `Typemark` object that [`typemark`](../typemark/README.md) returns, the core's typed JSON tree, and renders it as the HTML of spec [section 17](../../spec/typemark.md#17-html-mapping): the same elements, `typemark-{component}` classes, attributes and text as the `typemark html` command, unstyled. Any single component can be replaced. The package parses nothing: every string it renders is already a value in the tree, and it is rendered as text.

```tsx
import { parse } from "typemark";
import { Typemark, defaultComponents, type ComponentProps } from "@typemark/react";

const typemark = parse(source);

function Link(props: ComponentProps["link"]) {
  if (!props.node.destination.startsWith("https:")) return <defaultComponents.link {...props} />;
  return <a href={props.node.destination} rel="external" className="typemark-link">{props.children}</a>;
}

export function Page() {
  return <Typemark typemark={typemark} components={{ link: Link, bold: ({ children }) => <b>{children}</b> }} />;
}
```

## API

`<Typemark typemark components? renderInvalid? />` renders a document.

| Prop | Type | |
| --- | --- | --- |
| `typemark` | `Typemark` from `typemark` | The document: `{ document, diagnostics }`, as `parse` or `parseFile` returns it, or the JSON output of `typemark json` parsed with `JSON.parse`. |
| `components` | `Overrides` | Components to use instead of the defaults, by name. A name that is not a component is a type error. |
| `renderInvalid` | `boolean`, default `false` | Whether to render a document with errors (below). |

The package also exports `defaultComponents`, the default component of every name, so that an override can fall back to it (an override that is the default component itself counts as no override); `renderDepth`, `OVERRIDE_LEVELS`, `SERVER_DEPTH_LIMIT` and `TypemarkDepthError` (see "Depth limit"); and the types `ComponentName`, `ComponentProps` (the props of each component, by name), `Components`, `Overrides`, `OnlyComponentNames` and `TypemarkProps`. The tree types (`Node`, `Section`, ...) come from `typemark`.

## Components

There is one component for each node type of the tree ([`spec/tree.schema.json`](../../spec/tree.schema.json)), named after it, plus five for the parts of the HTML that are not one node. Each is given `node`, the node it renders, typed; `children`, where it has content, is the default rendering of that content with every override applied. The whitespace between elements belongs to the renderer, so a replaced component changes nothing around it.

| Component | Default rendering | Other props |
| --- | --- | --- |
| `document` | `<article class="typemark-document">` | `children` |
| `section` | `<section class="typemark-section">`: heading, data properties, body blocks, then the child sections, table or layout | `children` |
| `heading` | `<h1 class="typemark-heading">` to `<h6>` | `children` |
| `paragraph` | `<p class="typemark-paragraph">`, or only its content in a tight list; a task item's input is its first child | `tight`, `children` |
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
| `table` | `<table class="typemark-table">` with `<thead class="typemark-table-head">` and `<tbody class="typemark-table-body">` | `section`, `schema`, `header` (the column headers), `children` (the rows) |
| `table-row` | `<tr class="typemark-table-row">` for a row section | `node` (the row), `schema`, `children` (the cells) |
| `table-cell` | `<td class="typemark-table-cell">` | `declaration`, `field` (or `null`), `children` |
| `task` | `<input class="typemark-task" type="checkbox" disabled>` (or `type="radio"`), `checked` when checked, then a space | `node` (the item), `list` |

## Documents with errors

Only valid documents have HTML, and tools that publish must refuse invalid ones (spec section 16), so by default a document with an error (a diagnostic of severity `error`) renders nothing. Warnings do not count. Check `typemark.diagnostics` to show them instead.

With `renderInvalid`, the tree the core recovered is rendered anyway, for previews and editors. Every tree of the conformance fixtures, valid or not, renders without throwing. Nothing in it becomes markup: rejected raw HTML, rejected frontmatter and invalid values are shown as their source text, escaped like all text, and a link or image whose destination the core rejected (a REF-1 to REF-4 error on it, or on the definition it uses) has no `href` or `src`; its component is given `rejected: true`.

Whether a destination is valid is the core's verdict, and it reaches the renderer through the diagnostics. A tree that the core did not produce may have none, so the renderer also leaves out the `href` or `src` (and gives `rejected: true`) of any link or image whose destination starts with a scheme that REF-1 does not allow: links may use `https` and `mailto`, images `https`, compared without case, and a destination without a scheme (a relative path) is kept. This checks only the scheme, as spec/grammar.abnf's `scheme-prefix` defines it; it does not validate destinations.

## Output

With no overrides, the output is the core's HTML for the document. The tests check this for every valid conformance fixture, through `renderToStaticMarkup`, `renderToString`, client rendering with `react-dom/client` and hydration of the server output, both in a headless DOM. Where the bytes differ, they differ only in ways an HTML parser reads as the same DOM, and each way is a named rule of the comparison (below).

Four behaviours of React to know about, each checked by a test:

- **Image preloads.** React 19's server renderers (`renderToStaticMarkup`, `renderToString` and the streaming ones) write one `<link rel="preload" as="image" href>` for each distinct `src` of the `<img>` elements they render: in `<head>` when they render the whole page, and before the content otherwise. With `onHeaders` (`renderToReadableStream`, `renderToPipeableStream`), they are sent in a `Link` header instead and the HTML has none. Client rendering adds none.
- **Table warning.** In development builds, when React renders on the client (`createRoot` or `hydrateRoot`) a document with a typed table (`@table`), it logs "In HTML, whitespace text nodes cannot be a child of `<table>`" (and of `<thead>`, `<tbody>`, `<tr>`), once per place in the component tree, saying that this "will cause a hydration error". The HTML mapping writes a line feed inside each of these elements, the HTML parser keeps it as a text node, and hydration matches without a recoverable error. Documents without a table give no warning; production builds give none.
- **Serialization.** React escapes `'` as `&#x27;`, ends void elements with `/>` without a space, and writes the `checked` attribute of the task input after `disabled`.
- **Deep documents.** React's server renderer recurses once per element and per component; when it runs out of stack it retries the rest in a new task, and with React 19.3 the retried output loses elements without an error. See "Depth limit" below.

## Depth limit

`renderDepth(document, overridden)` measures how deeply a document nests as the renderer builds it: the greatest number, on any path from the document to a leaf, of elements the default components write (`<article>`, `<section>`, a layout's `<div>`, `<blockquote>`, `<ul>` and `<li>`, `<p>`, `<em>`, `<a>`, `<img>`, ...), plus `OVERRIDE_LEVELS` (2) for each node on the path whose component is overridden: an override is assumed to add at most a component and the default component it renders. The deepest document the core produces (sections 6 deep, each arranged by a layout, then 64 nested block quotes around a paragraph with 63 nested spans around an image) measures 141.

On the server (`renderToStaticMarkup`, `renderToString`, and hydration, which must match the server), a document deeper than `SERVER_DEPTH_LIMIT` (205) throws a `TypemarkDepthError` (with `depth`, `limit` and `renderer`) before anything is rendered, instead of losing content. Client rendering with `createRoot` has no limit: React's client renderer does not recurse per element. The default components are called as plain functions rather than rendered as components, so they add no level of their own.

The limit comes from measurements in fresh Node.js 22 processes, whose first render takes the most stack, with React's development build and the default stack. The cold tests (`test/cold.test.ts`) render every case in a fresh process: every valid fixture with no overrides and with every component overridden; the conformance fixtures at the core's nesting limits, the review's document (sections 1 to 6 around 64 block quotes around 63 spans), the deepest document the core produces, and a tree with every limit at once, each with no overrides, with each nesting component overridden alone, with all of them, and with every component, both by overrides that render the default component and by overrides that write their element themselves; and documents just within and just past the limit. Each server render is either exactly the expected HTML or, exactly when the depth exceeds the limit, a `TypemarkDepthError`; no render loses content or crashes. Without overrides, every document the core produces renders. With overrides, every conformance fixture renders, with any one nesting component or every component overridden; the deepest documents the core produces render on the server with some single nesting components overridden and are refused with others or with all of them (the cold test prints the table).
## Requirements

React 19.3.1 or a later 19.x (`react` is a peer dependency, `^19.3.1`, the version the tests run on) with `react-dom`, on the server and in browsers; the default components render DOM elements. `typemark` (`^0.1.0`) is a peer dependency for its types only: this package never imports it at run time, so the WebAssembly core is loaded only where `parse` is called. There are no other dependencies.

## Building from source

The tree types come from [`packages/typemark`](../typemark/README.md), which must be built first (it needs Rust and the `wasm32-unknown-unknown` target). Then, from this directory, with Node.js 22.12 or later:

```sh
npm ci
npm run build   # dist/, with tsc
npm run check   # type-check the sources and the tests (strict)
npm test        # build, then run the tests
```

The tests read the fixtures of [`tests/conformance`](../../tests/conformance/README.md) by path. Each valid fixture's output is compared with its expected HTML (`test/html-compare.ts`): both are parsed with jsdom's HTML parser, and the comparison allows only these rules, reporting how many fixtures needed each:

| Rule | Allows | Fixtures that need it (of 97) |
| --- | --- | --- |
| `escaping` | another escaping of the same character | 0 |
| `void-syntax` | `/>` instead of ` />` on a void element | 17 (`renderToStaticMarkup` and `renderToString`) |
| `attribute-order` | the same attributes in another order | 3 on the server and after hydration, 13 in the DOM that `createRoot` builds |
| `comments` | comments, which `renderToString` writes between adjacent text | 14 (`renderToString`), 14 (hydrated DOM) |
| `text-split` | adjacent text nodes, joined | 14 (`renderToString`), 14 (client DOM) |
| `image-preloads` | React's image preload links at the very start, each for an image that is rendered | 10 (server) |

Everything else is compared exactly, including every character of every text node: the line feeds between block elements are whitespace-only text nodes, and each must match, as must the text of code blocks. The comparison also checks that it models React's serializer and the spec's exactly, so a fixture that needs no rule is identical byte for byte (80 of 97 with `renderToStaticMarkup`, 70 with `renderToString`). Tests show, for each rule, that the nearest real difference still fails, and that removing or replacing any single line feed of any fixture's HTML fails. Other tests override each component in turn, render every invalid fixture and trees that the core did not produce, render cold (above), compile type tests against the built declarations, and check what `npm pack` would publish. `dist/` and `build/` are build output and stay out of Git.
