import type { ComponentType, ReactNode } from "react";
import type * as T from "typemark";

/**
 * The props of every component, by name. There is one component per node
 * type of the tree (`T.NodeType`), plus five for the parts of the HTML
 * mapping that are not a single node: `properties` (a section's data
 * properties), `table`, `table-row` and `table-cell` (a typed table), and
 * `task` (the input of a task item).
 *
 * `node` is the node being rendered, and `children`, where present, is the
 * default rendering of what goes inside it, overrides included.
 */
export interface ComponentProps {
  /** `<article class="typemark-document">`. */
  document: { node: T.Document; children: ReactNode };
  /** Rejected frontmatter (DOC-2), only in a document with errors: its text. */
  frontmatter: { node: T.Frontmatter };
  /** `<section class="typemark-section">`: heading, data properties, body blocks, then child sections, a table, or a layout. */
  section: { node: T.Section; children: ReactNode };
  /** `<h1 class="typemark-heading">` to `<h6>`. */
  heading: { node: T.Heading; children: ReactNode };
  /** A data property: `<dt class="typemark-property-name">` and `<dd class="typemark-property-value">`, with its value as `children`. */
  property: { node: T.Property; children: ReactNode };
  /** A row's field, inside its table cell: its value, given as `children`. */
  field: { node: T.Field; children: ReactNode };
  /** The value, as text. */
  "text-value": { node: T.TextValue };
  /** The inline content, given as `children`. */
  "markdown-value": { node: T.MarkdownValue; children: ReactNode };
  /** The decimal string. */
  "number-value": { node: T.NumberValue };
  /** `true` or `false`. */
  "boolean-value": { node: T.BooleanValue };
  /** The value of `@items`: nothing. Rendered right after the section's heading. */
  "type-name": { node: T.TypeName; property: T.Property };
  /** A collection's or table's schema: nothing. Rendered right after the section's heading. */
  schema: { node: T.Schema; property: T.Property };
  /** A table column's header: `<th class="typemark-table-header">`. */
  "field-declaration": { node: T.FieldDeclaration };
  /** The arrangement of a section's child sections, given as `children`: `<div class="typemark-row">`, `typemark-column`, or `typemark-grid`. */
  layout: { node: T.Layout; section: T.Section; children: ReactNode };
  /** The value of `@list`: nothing. Rendered right after the section's heading. */
  "list-mode": { node: T.ListMode; property: T.Property };
  /** A value that failed its syntax or type, only in a document with errors: its text. */
  "invalid-value": { node: T.InvalidValue };
  /** `<p class="typemark-paragraph">`, or only its content in a tight list (`tight`). A task item's input is the first child. */
  paragraph: { node: T.Paragraph; tight: boolean; children: ReactNode };
  /** `<hr class="typemark-thematic-break">`. */
  "thematic-break": { node: T.ThematicBreak };
  /** `<blockquote class="typemark-block-quote">`. */
  "block-quote": { node: T.BlockQuote; children: ReactNode };
  /** `<ul class="typemark-list">` or `<ol class="typemark-list">`. */
  list: { node: T.List; children: ReactNode };
  /** `<li class="typemark-list-item">`. */
  "list-item": { node: T.ListItem; list: T.List; children: ReactNode };
  /** `<pre class="typemark-code-block"><code class="typemark-code-block-content">`. */
  "code-block": { node: T.CodeBlock };
  /** Rejected raw HTML (MD-1), only in a document with errors: its source, as text. */
  "html-block": { node: T.HtmlBlock };
  /** A link reference definition: nothing. */
  definition: { node: T.Definition };
  /** The text. */
  text: { node: T.Text };
  /** A line feed. */
  "soft-break": { node: T.SoftBreak };
  /** `<br class="typemark-hard-break">` and a line feed. */
  "hard-break": { node: T.HardBreak };
  /** `<code class="typemark-code">`. */
  code: { node: T.Code };
  /** `<em class="typemark-italic">`. */
  italic: { node: T.Italic; children: ReactNode };
  /** `<strong class="typemark-bold">`. */
  bold: { node: T.Bold; children: ReactNode };
  /** `<u class="typemark-underline">`. */
  underline: { node: T.Underline; children: ReactNode };
  /** `<a class="typemark-link">`. `rejected` is true when the core rejected the destination, in a document with errors; then there is no `href`. */
  link: { node: T.Link; rejected: boolean; children: ReactNode };
  /** `<img class="typemark-image">`. `rejected` is true when the core rejected the source, in a document with errors; then there is no `src`. */
  image: { node: T.Image; rejected: boolean };
  /** Rejected inline HTML (MD-1), only in a document with errors: its source, as text. */
  "html-inline": { node: T.HtmlInline };
  /** `<dl class="typemark-properties">` around a section's data properties, given as `children`. */
  properties: { section: T.Section; properties: T.Property[]; children: ReactNode };
  /** `<table class="typemark-table">` with a header row (`header`, the column headers) and the rows (`children`). */
  table: { section: T.Section; schema: T.Schema; header: ReactNode; children: ReactNode };
  /** `<tr class="typemark-table-row">` for a row section, with its cells as `children`. */
  "table-row": { node: T.Section; schema: T.Schema; children: ReactNode };
  /** `<td class="typemark-table-cell">` for a column, with the row's field (`null` when not supplied) as `children`. */
  "table-cell": { declaration: T.FieldDeclaration; field: T.Field | null; children: ReactNode };
  /** `<input class="typemark-task">` of a task item, and a space. */
  task: { node: T.ListItem; list: T.List };
}

/** The name of a component: a node type, or one of the five parts of the HTML mapping that are not a single node. */
export type ComponentName = keyof ComponentProps;

/** A component for every name. */
export type Components = { readonly [K in ComponentName]: ComponentType<ComponentProps[K]> };

/** Replacements for any of the components. */
export type Overrides = { readonly [K in ComponentName]?: ComponentType<ComponentProps[K]> };

/** Makes every key of `C` that is not a component name an error. */
export type OnlyComponentNames<C> = { readonly [K in Exclude<keyof C, ComponentName>]: never };

export interface TypemarkProps<C extends Overrides = Overrides> {
  /** The `Typemark` object: the core's JSON output, as `parse` from the `typemark` package returns it. */
  typemark: T.Typemark;
  /** Components to use instead of the defaults, by name. Every other component keeps its default rendering. */
  components?: C & OnlyComponentNames<C>;
  /**
   * Whether to render a document with errors. By default such a document
   * renders nothing, because only valid documents have HTML and tools that
   * publish must refuse invalid ones (spec section 16). With `true`, the
   * recovered tree is rendered: rejected constructs (raw HTML, frontmatter,
   * invalid values) as their text, and links and images whose destination
   * the core rejected without `href` or `src`.
   */
  renderInvalid?: boolean;
  /**
   * How many levels of nesting each overridden component may add around
   * what it renders, at most: a positive integer, OVERRIDE_LEVELS (4) by
   * default. The depth limit counts this many for every overridden node;
   * overrides that add more than they declare are outside the guarantee
   * that nothing is lost. Anything but a positive integer throws a
   * TypeError.
   */
  overrideLevels?: number;
}
