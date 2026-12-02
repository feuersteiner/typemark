// Trees at the nesting limits of the core, built by hand: the core never
// nests deeper (spec MD-10, MD-11, MD-13: blocks to depth 64, inline content
// to height 64; SEC-1: sections to depth 6). This file is the same in
// packages/react/test and packages/svelte/test, and a test there checks it.

import type { Block, Inline, Paragraph, Section, Typemark } from "typemark";

const range = { start: "0", end: "0" };
const text = (value: string): Inline => ({ type: "text", range, value });
const KINDS = ["italic", "bold", "underline"] as const;

/** `n` emphasis spans nested around a word, italic, bold and underline in turn: height n + 1. */
export function emphasis(n: number): Inline {
  let node = text("deep");
  for (let i = 0; i < n; i += 1) node = { type: KINDS[i % 3] ?? "italic", range, children: [node] };
  return node;
}

/** A paragraph at the inline limit: 63 nested spans (height 64), and a link around 62 nested spans (height 64). */
export function deepParagraph(): Paragraph {
  const link: Inline = { type: "link", range, destination: "https://example.com/", title: "T", children: [emphasis(62)] };
  return { type: "paragraph", range, children: [emphasis(63), text(" and "), link] };
}

/** `n` block quotes nested around a block: the innermost quote has depth n. */
export function quotes(n: number, inner: Block): Block {
  let node = inner;
  for (let i = 0; i < n; i += 1) node = { type: "block-quote", range, children: [node] };
  return node;
}

/** Lists and list items in turn, to depth `n` (even): the innermost item, at depth n, holds a block. */
export function lists(n: number, inner: Block, tight: boolean): Block {
  let node = inner;
  for (let i = 0; i < n / 2; i += 1) {
    node = {
      type: "list",
      range,
      ordered: i % 2 === 1,
      start: i % 2 === 1 ? "1" : null,
      tight,
      mode: null,
      children: [{ type: "list-item", range, checked: null, children: [node] }],
    } as Block;
  }
  return node;
}

/** The greatest number of nested block quotes, lists and list items in a tree, and the greatest inline height. */
export function nesting(typemark: Typemark): { blocks: number; inline: number } {
  let blocks = 0;
  let inline = 0;
  const visit = (value: unknown, depth: number): number => {
    if (Array.isArray(value)) return value.reduce((max: number, item) => Math.max(max, visit(item, depth)), 0);
    if (typeof value !== "object" || value === null) return 0;
    const type = (value as { type?: unknown }).type;
    const container = type === "block-quote" || type === "list" || type === "list-item";
    const here = container ? depth + 1 : depth;
    blocks = Math.max(blocks, here);
    let height = 0;
    for (const [key, child] of Object.entries(value)) if (key !== "range") height = Math.max(height, visit(child, here));
    const inlineNode = type === "text" || type === "code" || type === "soft-break" || type === "hard-break" || type === "image" || type === "html-inline";
    const span = type === "italic" || type === "bold" || type === "underline" || type === "link";
    const result = inlineNode ? 1 : span ? height + 1 : 0;
    inline = Math.max(inline, result);
    return span || inlineNode ? result : 0;
  };
  visit(typemark.document, 0);
  return { blocks, inline };
}

function heading(depth: Section["depth"], title: string): Section["heading"] {
  return { type: "heading", range, depth, children: [text(title)] };
}

function section(depth: Section["depth"], title: string, children: Section["children"], properties: Section["properties"] = [], fields: Section["fields"] = null): Section {
  return { type: "section", range, depth, title, heading: heading(depth, title), properties, fields, children };
}

/** A document with one section holding `body`. */
export function documentOf(body: Block[]): Typemark {
  return { document: { type: "document", range, children: [section("1", "Doc", body)] }, diagnostics: [] };
}

/**
 * Every limit at once: sections to depth 6; at depth 6, 64 nested block
 * quotes and lists to depth 64 (tight and loose), each around a paragraph at
 * the inline limit; and at depth 5, a table whose cells hold inline content
 * at the limit.
 */
export function deepest(): Typemark {
  const schema = {
    type: "schema" as const,
    range,
    fields: [
      { type: "field-declaration" as const, range, name: "title", optional: false, fieldType: "text" as const, rules: [] },
      { type: "field-declaration" as const, range, name: "desc", optional: false, fieldType: "markdown" as const, rules: [] },
    ],
  };
  const row = section("6", "Row", [], [], [
    { type: "field", range, name: "title", value: { type: "text-value", range, value: "Row" } },
    { type: "field", range, name: "desc", value: { type: "markdown-value", range, children: [emphasis(63)] } },
  ]);
  const table = section("5", "Table", [row], [{ type: "property", range, name: "table", value: schema }]);
  const bottom = section("6", "Bottom", [quotes(64, deepParagraph()), lists(64, deepParagraph(), true), lists(64, deepParagraph(), false)]);
  const five = section("5", "Five", [bottom]);
  const four = section("4", "Four", [table, five]);
  const three = section("3", "Three", [four]);
  const two = section("2", "Two", [three]);
  return { document: { type: "document", range, children: [section("1", "Deepest", [two])] }, diagnostics: [] };
}
