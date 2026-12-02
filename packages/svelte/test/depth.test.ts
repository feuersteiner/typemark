// renderDepth is exactly the element nesting of the HTML without overrides,
// for every valid fixture and for the deepest documents the core produces;
// overriding a component that writes an element on a deepest path makes it
// deeper by the declared levels; and overrideLevels must be a positive
// integer. This file is the same in packages/react/test and
// packages/svelte/test apart from its imports.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Typemark as Tree } from "typemark";
import { defaultComponents, OVERRIDE_LEVELS, renderDepth } from "@typemark/svelte";
import { coldDocuments } from "./cold/documents.ts";
import { parse, type Canonical, type CanonicalElement } from "./html-compare.ts";

/** The component that writes an element with this class. */
const COMPONENT_OF: Record<string, string> = {
  "typemark-document": "document",
  "typemark-section": "section",
  "typemark-heading": "heading",
  "typemark-properties": "properties",
  "typemark-property-name": "property",
  "typemark-property-value": "property",
  "typemark-row": "layout",
  "typemark-column": "layout",
  "typemark-grid": "layout",
  "typemark-table": "table",
  "typemark-table-head": "table",
  "typemark-table-body": "table",
  "typemark-table-header": "field-declaration",
  "typemark-table-cell": "table-cell",
  "typemark-paragraph": "paragraph",
  "typemark-thematic-break": "thematic-break",
  "typemark-code-block": "code-block",
  "typemark-code-block-content": "code-block",
  "typemark-block-quote": "block-quote",
  "typemark-list": "list",
  "typemark-list-item": "list-item",
  "typemark-task": "task",
  "typemark-italic": "italic",
  "typemark-bold": "bold",
  "typemark-underline": "underline",
  "typemark-code": "code",
  "typemark-link": "link",
  "typemark-image": "image",
  "typemark-hard-break": "hard-break",
};

/** The greatest element nesting of HTML, and the components on the chains of elements that reach it. */
function nesting(html: string): { depth: number; components: Set<string> } {
  let depth = 0;
  let chains: string[][] = [];
  const visit = (nodes: Canonical[], chain: CanonicalElement[]): void => {
    for (const node of nodes) {
      if (typeof node === "string" || !("tag" in node)) continue;
      const here = [...chain, node];
      if (here.length > depth) {
        depth = here.length;
        chains = [];
      }
      if (here.length === depth) {
        chains.push(
          here.map((element, i) => {
            const name = COMPONENT_OF[element.attributes.find(([n]) => n === "class")?.[1] ?? ""] ?? "";
            // A row of the header is the table component's; of the body, table-row's.
            const inHead = here.slice(0, i).some((e) => e.attributes.some(([n, v]) => n === "class" && v === "typemark-table-head"));
            return element.attributes.some(([n, v]) => n === "class" && v === "typemark-table-row") ? (inHead ? "table" : "table-row") : name;
          }),
        );
      }
      visit(node.children, here);
    }
  };
  visit(parse(html), []);
  return { depth, components: new Set(chains.flat()) };
}

const documents = await coldDocuments();

test("without overrides, renderDepth is exactly the element nesting of the expected HTML", (t) => {
  for (const document of documents) {
    assert.equal(renderDepth(document.typemark.document, new Set()), nesting(document.expected).depth, document.name);
  }
  const deepest = Math.max(...documents.map((d) => renderDepth(d.typemark.document, new Set())));
  t.diagnostic(`${documents.length} documents; the deepest measures ${deepest}`);
});

test("overriding a component that writes an element on a deepest path adds the declared levels", () => {
  const tree = (document: (typeof documents)[number]): Tree => document.typemark;
  for (const document of documents) {
    const base = renderDepth(tree(document).document, new Set());
    const { components } = nesting(document.expected);
    for (const name of Object.keys(defaultComponents)) {
      for (const levels of [1, OVERRIDE_LEVELS, 7]) {
        const depth = renderDepth(tree(document).document, new Set([name]), levels);
        assert.ok(depth >= base, `${document.name}, ${name}`);
        if (components.has(name)) assert.ok(depth >= base + levels, `${document.name}: overriding ${name} with ${levels} levels gives ${depth}, not at least ${base + levels}`);
      }
    }
  }
});

test("overrideLevels must be a positive integer", () => {
  const document = documents[0];
  assert.ok(document);
  for (const levels of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => renderDepth(document.typemark.document, new Set(), levels), TypeError, String(levels));
  }
  assert.equal(renderDepth(document.typemark.document, new Set(["document"]), 1), renderDepth(document.typemark.document, new Set()) + 1);
});
