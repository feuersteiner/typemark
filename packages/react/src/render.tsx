// The renderer: walks the tree once and gives every node to its component,
// the override if there is one and the default otherwise, together with the
// default rendering of its children. It writes the newlines of spec 17.2
// between elements itself, so the components only write elements.

import { cloneElement, createElement, isValidElement, type Attributes, type ComponentType, type Key, type ReactNode } from "react";
import type * as T from "typemark";
import { defaultComponents } from "./defaults.js";
import { checkOverrideLevels, hasErrors, isRejected, isStructural, Lines, NEWLINE, OVERRIDE_LEVELS, rejectedDestinations, renderDepth, taskParagraph, TypemarkDepthError } from "./mapping.js";
import type { ComponentName, ComponentProps, Overrides, TypemarkProps } from "./types.js";

interface Context {
  readonly components: Overrides;
  readonly rejected: ReadonlySet<string>;
}

/** The task item whose input goes before a paragraph's content, if any. */
interface Task {
  readonly item: T.ListItem;
  readonly list: T.List;
}

/**
 * The rendering of a node by its component. An override is rendered as a
 * React component. A default component is a plain function of its props
 * without hooks, so it is called here and its elements are used directly:
 * this halves the depth of the element tree. React's server renderer
 * recurses once per level of that tree, and when it runs out of stack it
 * retries the subtree in a new task and, with React 19.3, its output loses
 * elements; the core nests documents up to 64 blocks and 64 inline spans
 * deep, and with a component around every element such a document came
 * close enough to the default stack size for that to happen.
 */
function element<K extends ComponentName>(context: Context, name: K, props: ComponentProps[K], key: Key): ReactNode {
  const override = context.components[name] as ComponentType<ComponentProps[K]> | undefined;
  const fallback = defaultComponents[name] as unknown as (props: ComponentProps[K]) => ReactNode;
  if (override !== undefined && (override as unknown) !== fallback) return createElement(override, { ...props, key } as ComponentProps[K] & Attributes);
  const rendered = fallback(props);
  return isValidElement(rendered) ? cloneElement(rendered, { key }) : rendered;
}

function unreachable(_: never): null {
  return null;
}

/**
 * Inline nodes as children: a single node on its own rather than in an
 * array, which saves React's server renderer a level of recursion for each
 * nested span.
 */
function inlines(context: Context, nodes: readonly T.Inline[]): ReactNode {
  const only = nodes.length === 1 ? nodes[0] : undefined;
  if (only !== undefined) return inline(context, only, 0);
  return nodes.map((node, index) => inline(context, node, index));
}

function inline(context: Context, node: T.Inline, key: Key): ReactNode {
  switch (node.type) {
    case "text":
      return element(context, "text", { node }, key);
    case "soft-break":
      return element(context, "soft-break", { node }, key);
    case "hard-break":
      return element(context, "hard-break", { node }, key);
    case "code":
      return element(context, "code", { node }, key);
    case "italic":
      return element(context, "italic", { node, children: inlines(context, node.children) }, key);
    case "bold":
      return element(context, "bold", { node, children: inlines(context, node.children) }, key);
    case "underline":
      return element(context, "underline", { node, children: inlines(context, node.children) }, key);
    case "link":
      return element(context, "link", { node, rejected: isRejected(context.rejected, node.destination, "link"), children: inlines(context, node.children) }, key);
    case "image":
      return element(context, "image", { node, rejected: isRejected(context.rejected, node.src, "image") }, key);
    case "html-inline":
      return element(context, "html-inline", { node }, key);
    default:
      return unreachable(node);
  }
}

/** A value in a `<dd>` or `<td>` (spec 17.2). Structural values are never data, so they render nothing here. */
function value(context: Context, node: T.Property["value"], key: Key): ReactNode {
  switch (node.type) {
    case "text-value":
      return element(context, "text-value", { node }, key);
    case "markdown-value":
      return element(context, "markdown-value", { node, children: inlines(context, node.children) }, key);
    case "number-value":
      return element(context, "number-value", { node }, key);
    case "boolean-value":
      return element(context, "boolean-value", { node }, key);
    case "invalid-value":
      return element(context, "invalid-value", { node }, key);
    case "link":
    case "image":
      return inline(context, node, key);
    case "type-name":
    case "schema":
    case "layout":
    case "list-mode":
      return null;
    default:
      return unreachable(node);
  }
}

/** A structural declaration without HTML of its own, rendered (as nothing, by default) right after the heading. */
function declaration(context: Context, property: T.Property, key: Key): ReactNode {
  const node = property.value;
  switch (node.type) {
    case "type-name":
      return element(context, "type-name", { node, property }, key);
    case "schema":
      return element(context, "schema", { node, property }, key);
    case "list-mode":
      return element(context, "list-mode", { node, property }, key);
    default:
      return null;
  }
}

function block(context: Context, node: T.Section | T.Block | T.Frontmatter, tight: boolean, task: Task | null, key: Key): ReactNode {
  switch (node.type) {
    case "section":
      return section(context, node, key);
    case "frontmatter":
      return element(context, "frontmatter", { node }, key);
    case "paragraph": {
      const content = inlines(context, node.children);
      const input = task === null ? null : element(context, "task", { node: task.item, list: task.list }, "task");
      const children = input === null ? content : [input, ...(Array.isArray(content) ? content : [content])];
      return element(context, "paragraph", { node, tight, children }, key);
    }
    case "heading":
      return element(context, "heading", { node, children: inlines(context, node.children) }, key);
    case "thematic-break":
      return element(context, "thematic-break", { node }, key);
    case "block-quote": {
      const lines = new Lines<ReactNode>(true);
      lines.blocks(node.children, false, (child, index) => block(context, child, false, null, index));
      lines.end();
      return element(context, "block-quote", { node, children: [NEWLINE, ...lines.parts] }, key);
    }
    case "list": {
      const lines = new Lines<ReactNode>(true);
      node.children.forEach((item, index) => lines.block(listItem(context, item, node, index)));
      lines.end();
      return element(context, "list", { node, children: [NEWLINE, ...lines.parts] }, key);
    }
    case "code-block":
      return element(context, "code-block", { node }, key);
    case "html-block":
      return element(context, "html-block", { node }, key);
    case "definition":
      return element(context, "definition", { node }, key);
    default:
      return unreachable(node);
  }
}

function listItem(context: Context, item: T.ListItem, list: T.List, key: Key): ReactNode {
  // The item's content follows `<li>` directly, and `</li>` follows it
  // directly too: no newline at either end unless a block element needs one.
  const lines = new Lines<ReactNode>(false);
  const taskIndex = item.checked === null ? -1 : taskParagraph(item.children);
  lines.blocks(item.children, list.tight, (child, index) =>
    block(context, child, list.tight, index === taskIndex ? { item, list } : null, index),
  );
  return element(context, "list-item", { node: item, list, children: lines.parts }, key);
}

function section(context: Context, node: T.Section, key: Key): ReactNode {
  const lines = new Lines<ReactNode>(true);
  lines.block(element(context, "heading", { node: node.heading, children: inlines(context, node.heading.children) }, "heading"));

  const data: T.Property[] = [];
  node.properties.forEach((property, index) => {
    if (isStructural(node, property)) lines.silent(declaration(context, property, `declaration-${index}`));
    else data.push(property);
  });
  if (data.length > 0) {
    const children = [
      NEWLINE,
      ...data.flatMap((property, index) => [element(context, "property", { node: property, children: value(context, property.value, "value") }, index), NEWLINE]),
    ];
    lines.block(element(context, "properties", { section: node, properties: data, children }, "properties"));
  }

  const body: (T.Section | T.Block)[] = [];
  const sections: T.Section[] = [];
  for (const child of node.children) (child.type === "section" ? sections : body).push(child);
  lines.blocks(body, false, (child, index) => block(context, child, false, null, `body-${index}`));

  const table = node.properties.find((property) => property.name === "table")?.value;
  const layout = node.properties.find((property) => property.name === "layout")?.value;
  if (table?.type === "schema") {
    lines.block(tableElement(context, node, table, sections));
  } else if (layout?.type === "layout") {
    const arranged = new Lines<ReactNode>(true);
    sections.forEach((child, index) => arranged.block(section(context, child, index)));
    arranged.end();
    lines.block(element(context, "layout", { node: layout, section: node, children: [NEWLINE, ...arranged.parts] }, "layout"));
  } else {
    sections.forEach((child, index) => lines.block(section(context, child, `section-${index}`)));
  }
  lines.end();
  return element(context, "section", { node, children: [NEWLINE, ...lines.parts] }, key);
}

function tableElement(context: Context, node: T.Section, schema: T.Schema, rows: readonly T.Section[]): ReactNode {
  const header = schema.fields.flatMap((declaration, index) => [element(context, "field-declaration", { node: declaration }, index), NEWLINE]);
  const children = rows.flatMap((row, index) => {
    const cells = schema.fields.flatMap((declaration, cell) => {
      const field = row.fields?.find((candidate) => candidate.name === declaration.name) ?? null;
      const content = field === null ? null : element(context, "field", { node: field, children: value(context, field.value, "value") }, "field");
      return [element(context, "table-cell", { declaration, field, children: content }, cell), NEWLINE];
    });
    return [element(context, "table-row", { node: row, schema, children: [NEWLINE, ...cells] }, index), NEWLINE];
  });
  return element(context, "table", { section: node, schema, header, children }, "table");
}

/**
 * The deepest nesting (renderDepth, with overrideLevels for each overridden
 * node) that the renderer builds. React's server renderer recurses once
 * per element and per component; when it runs out of stack it retries the
 * rest in a new task whose output, with React 19.3, loses elements without
 * an error. Measured with the default stack of Node.js 22, in fresh
 * processes (the most stack each level takes) and React's development
 * build, a chain of block quotes first lost elements at a depth of 210 with
 * renderToReadableStream and 214 with renderToStaticMarkup and
 * renderToString, and every kind of level an override can add (an element,
 * a fragment, a component, a context provider, memo, forwardRef, Suspense)
 * cost at most 0.92 of a block quote level (memo; the others at most
 * 0.81). The limit keeps 50 levels below
 * the first loss. The deepest document the core produces measures 141
 * without overrides. The limit applies to every way of rendering, client
 * rendering included, so that the server and the client agree.
 */
export const DEPTH_LIMIT = 160;

/**
 * Renders a `Typemark` object: the HTML of spec section 17 as React
 * elements, with any component replaced by `components`. A document with
 * errors renders nothing unless `renderInvalid` is set. A document deeper
 * than DEPTH_LIMIT throws a TypemarkDepthError instead. It calls no hooks.
 */
export function Typemark<C extends Overrides = Overrides>({ typemark, components, renderInvalid = false, overrideLevels = OVERRIDE_LEVELS }: TypemarkProps<C>): ReactNode {
  checkOverrideLevels(overrideLevels);
  if (!renderInvalid && hasErrors(typemark)) return null;
  const overrides: Overrides = components ?? {};
  const overridden = new Set(Object.entries(overrides).flatMap(([name, component]) => (component === undefined || component === defaultComponents[name as ComponentName] ? [] : [name])));
  const depth = renderDepth(typemark.document, overridden, overrideLevels);
  if (depth > DEPTH_LIMIT) throw new TypemarkDepthError(depth, DEPTH_LIMIT, "React rendering");
  const context: Context = { components: overrides, rejected: rejectedDestinations(typemark) };
  const document = typemark.document;
  const lines = new Lines<ReactNode>(true);
  lines.blocks(document.children, false, (child, index) => block(context, child, false, null, index));
  lines.end();
  return [element(context, "document", { node: document, children: [NEWLINE, ...lines.parts] }, "document"), NEWLINE];
}
