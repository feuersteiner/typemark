// The HTML mapping of spec section 17 written straight into the DOM, for
// documents that nest more deeply than Svelte's client runtime can build
// with components (see CLIENT_DEPTH_LIMIT in Typemark.svelte). It is used
// only on the client and only when no component is overridden, and it
// writes exactly what the default components write: the tests compare its
// DOM with the expected HTML of every valid fixture. Text is always a text
// node and attribute values are set with setAttribute, so no document text
// becomes markup. It uses no recursion of its own beyond one plain function
// call per level, far less stack than a component per level.

import type { Block, Document, Frontmatter, Inline, List, ListItem, Property, Schema, Section } from "typemark";
import { isRejected, isStructural, language, Lines, NEWLINE, taskParagraph } from "./mapping.js";

type Part = globalThis.Node | typeof NEWLINE;

/** The parts that Lines collected, each block's parts in turn. */
function flatten(parts: readonly (Part[] | typeof NEWLINE)[]): Part[] {
  const out: Part[] = [];
  for (const part of parts) {
    if (part === NEWLINE) out.push(NEWLINE);
    else out.push(...part);
  }
  return out;
}

/** Fills an `<article class="typemark-document">` with the document's content. */
export function fillDocument(article: HTMLElement, document: Document, rejected: ReadonlySet<string>): void {
  const doc = article.ownerDocument;

  const element = (tag: string, className: string, attributes: [string, string | null][] = []): HTMLElement => {
    const result = doc.createElement(tag);
    result.setAttribute("class", className);
    for (const [name, value] of attributes) if (value !== null) result.setAttribute(name, value);
    return result;
  };
  const append = (parent: globalThis.Node, parts: readonly Part[]): void => {
    for (const part of parts) parent.appendChild(part === NEWLINE ? doc.createTextNode(NEWLINE) : part);
  };
  const withChildren = (parent: HTMLElement, parts: readonly Part[]): HTMLElement => {
    append(parent, parts);
    return parent;
  };

  const inlines = (nodes: readonly Inline[]): Part[] => nodes.map(inline).flat();
  const inline = (node: Inline): Part[] => {
    switch (node.type) {
      case "text":
      case "html-inline":
        return [doc.createTextNode(node.value)];
      case "soft-break":
        return [NEWLINE];
      case "hard-break":
        return [element("br", "typemark-hard-break"), NEWLINE];
      case "code":
        return [withChildren(element("code", "typemark-code"), [doc.createTextNode(node.value)])];
      case "italic":
        return [withChildren(element("em", "typemark-italic"), inlines(node.children))];
      case "bold":
        return [withChildren(element("strong", "typemark-bold"), inlines(node.children))];
      case "underline":
        return [withChildren(element("u", "typemark-underline"), inlines(node.children))];
      case "link": {
        const href = isRejected(rejected, node.destination, "link") ? null : node.destination;
        return [withChildren(element("a", "typemark-link", [["href", href], ["title", node.title]]), inlines(node.children))];
      }
      case "image":
        return [
          element("img", "typemark-image", [
            ["src", isRejected(rejected, node.src, "image") ? null : node.src],
            ["alt", node.alt ?? ""],
            ["width", node.width],
            ["height", node.height],
          ]),
        ];
    }
  };

  const value = (node: Property["value"]): Part[] => {
    switch (node.type) {
      case "text-value":
      case "number-value":
        return [doc.createTextNode(node.value)];
      case "boolean-value":
        return [doc.createTextNode(node.value ? "true" : "false")];
      case "invalid-value":
        return [doc.createTextNode(node.raw)];
      case "markdown-value":
        return inlines(node.children);
      case "link":
      case "image":
        return inline(node);
      default:
        return [];
    }
  };

  const task = (item: ListItem, list: List): Part[] => {
    const attributes: [string, string | null][] = [["type", list.mode === "radio" ? "radio" : "checkbox"], ["checked", item.checked === true ? "" : null], ["disabled", ""]];
    return [element("input", "typemark-task", attributes), doc.createTextNode(" ")];
  };

  const blocks = (nodes: readonly (Section | Block | Frontmatter)[], tight: boolean, atLineStart: boolean, end: boolean, taskOf: { item: ListItem; list: List; index: number } | null): Part[] => {
    const lines = new Lines<Part[]>(atLineStart);
    lines.blocks(nodes, tight, (node, index) => block(node, tight, taskOf !== null && taskOf.index === index ? taskOf : null));
    if (end) lines.end();
    return flatten(lines.parts);
  };

  const block = (node: Section | Block | Frontmatter, tight: boolean, taskOf: { item: ListItem; list: List } | null): Part[] => {
    switch (node.type) {
      case "section":
        return [section(node)];
      case "frontmatter":
      case "html-block":
        return [doc.createTextNode(node.value)];
      case "definition":
        return [];
      case "paragraph": {
        const content = [...(taskOf === null ? [] : task(taskOf.item, taskOf.list)), ...inlines(node.children)];
        return tight ? content : [withChildren(element("p", "typemark-paragraph"), content)];
      }
      case "heading":
        return [withChildren(element(`h${node.depth}`, "typemark-heading"), inlines(node.children))];
      case "thematic-break":
        return [element("hr", "typemark-thematic-break")];
      case "code-block": {
        const code = withChildren(element("code", "typemark-code-block-content"), [doc.createTextNode(node.value)]);
        return [withChildren(element("pre", "typemark-code-block", [["data-language", language(node.info)]]), [code])];
      }
      case "block-quote":
        return [withChildren(element("blockquote", "typemark-block-quote"), [NEWLINE, ...blocks(node.children, false, true, true, null)])];
      case "list": {
        const parts: Part[] = [NEWLINE];
        for (const item of node.children) {
          const taskOf = item.checked === null ? null : { item, list: node, index: taskParagraph(item.children) };
          parts.push(withChildren(element("li", "typemark-list-item"), blocks(item.children, node.tight, false, false, taskOf)), NEWLINE);
        }
        const list = node.ordered ? element("ol", "typemark-list", [["start", node.start === "1" ? null : node.start]]) : element("ul", "typemark-list");
        return [withChildren(list, parts)];
      }
    }
  };

  const table = (schema: Schema, rows: readonly Section[]): HTMLElement => {
    const header: Part[] = [NEWLINE];
    for (const field of schema.fields) header.push(withChildren(element("th", "typemark-table-header"), [doc.createTextNode(field.name)]), NEWLINE);
    const body: Part[] = [NEWLINE];
    for (const row of rows) {
      const cells: Part[] = [NEWLINE];
      for (const declaration of schema.fields) {
        const field = row.fields?.find((candidate) => candidate.name === declaration.name) ?? null;
        cells.push(withChildren(element("td", "typemark-table-cell"), field === null ? [] : value(field.value)), NEWLINE);
      }
      body.push(withChildren(element("tr", "typemark-table-row"), cells), NEWLINE);
    }
    const head = withChildren(element("thead", "typemark-table-head"), [NEWLINE, withChildren(element("tr", "typemark-table-row"), header), NEWLINE]);
    return withChildren(element("table", "typemark-table"), [NEWLINE, head, NEWLINE, withChildren(element("tbody", "typemark-table-body"), body), NEWLINE]);
  };

  const section = (node: Section): HTMLElement => {
    const lines = new Lines<Part[]>(true);
    lines.block(block(node.heading, false, null));
    const data = node.properties.filter((property) => !isStructural(node, property));
    if (data.length > 0) {
      const parts: Part[] = [NEWLINE];
      for (const property of data) {
        parts.push(withChildren(element("dt", "typemark-property-name"), [doc.createTextNode(property.name)]), NEWLINE);
        parts.push(withChildren(element("dd", "typemark-property-value"), value(property.value)), NEWLINE);
      }
      lines.block([withChildren(element("dl", "typemark-properties"), parts)]);
    }
    const body: (Section | Block)[] = [];
    const sections: Section[] = [];
    for (const child of node.children) (child.type === "section" ? sections : body).push(child);
    lines.blocks(body, false, (child) => block(child, false, null));
    const tableValue = node.properties.find((property) => property.name === "table")?.value;
    const layout = node.properties.find((property) => property.name === "layout")?.value;
    if (tableValue?.type === "schema") {
      lines.block([table(tableValue, sections)]);
    } else if (layout?.type === "layout") {
      const arranged = new Lines<Part[]>(true);
      for (const child of sections) arranged.block([section(child)]);
      arranged.end();
      const attributes: [string, string | null][] = layout.mode === "grid" ? [["data-columns", layout.columns], ["data-rows", layout.rows]] : [];
      const container = element("div", `typemark-${layout.mode}`, attributes);
      lines.block([withChildren(container, [NEWLINE, ...flatten(arranged.parts)])]);
    } else {
      for (const child of sections) lines.block([section(child)]);
    }
    lines.end();
    return withChildren(element("section", "typemark-section"), [NEWLINE, ...flatten(lines.parts)]);
  };

  const lines = new Lines<Part[]>(true);
  lines.blocks(document.children, false, (child) => block(child, false, null));
  lines.end();
  article.replaceChildren();
  append(article, [NEWLINE, ...flatten(lines.parts)]);
}
