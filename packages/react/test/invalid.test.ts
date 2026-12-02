// A document with errors renders nothing by default, and with
// `renderInvalid` renders its recovered tree safely: no document text
// becomes markup, and no rejected destination becomes a link.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Typemark as Tree } from "typemark";
import { Typemark } from "@typemark/react";
import { canonical, elements, withoutImagePreloads } from "./html-compare.js";
import { invalidFixtures, validFixtures } from "./support.js";

const REFERENCE_CODES = new Set(["unsupported-scheme", "invalid-url", "invalid-relative-path", "reference-outside-root", "reference-not-found"]);

/** The destinations of the links, images, and definitions that carry a reference error. */
function rejected(typemark: Tree): string[] {
  const ranges = typemark.diagnostics.filter((d) => REFERENCE_CODES.has(d.code)).map((d) => `${d.range.start}:${d.range.end}`);
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    const node = value as { type?: string; range?: { start: string; end: string }; destination?: string; src?: string };
    if (node.range && ranges.includes(`${node.range.start}:${node.range.end}`)) {
      if (node.type === "link" || node.type === "definition") found.push(node.destination ?? "");
      if (node.type === "image") found.push(node.src ?? "");
    }
    for (const child of Object.values(value)) visit(child);
  };
  visit(typemark.document);
  return found;
}

/** The values of the document's rejected HTML and frontmatter, which must appear as text. */
function rejectedText(typemark: Tree): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    const node = value as { type?: string; value?: string };
    if (node.type === "html-block" || node.type === "html-inline" || node.type === "frontmatter") found.push(node.value ?? "");
    for (const child of Object.values(value)) visit(child);
  };
  visit(typemark.document);
  return found.filter((text) => text.trim() !== "");
}

function text(tree: ReturnType<typeof canonical>): string {
  return tree.map((node) => (typeof node === "string" ? node : "children" in node ? text(node.children) : "")).join("");
}

test("a document with errors renders nothing by default", () => {
  assert.ok(invalidFixtures.length > 0);
  for (const fixture of invalidFixtures) {
    assert.equal(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark })), "", fixture.name);
    assert.equal(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, renderInvalid: false })), "", fixture.name);
  }
});

test("renderInvalid does not change a valid document", () => {
  for (const fixture of validFixtures) {
    const html = renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark }));
    assert.equal(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, renderInvalid: true })), html, fixture.name);
  }
});

test("every invalid fixture renders with renderInvalid, with only typemark elements and rejected HTML as text", (t) => {
  let withRejectedText = 0;
  for (const fixture of invalidFixtures) {
    const tree = withoutImagePreloads(canonical(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, renderInvalid: true }))));
    assert.ok(tree.length > 0, fixture.name);
    for (const element of elements(tree)) {
      assert.ok(element.attributes.some(([name, value]) => name === "class" && value.startsWith("typemark-")), `${fixture.name}: <${element.tag}>`);
      assert.ok(!element.attributes.some(([name]) => name === "style" || name.startsWith("on")), `${fixture.name}: <${element.tag}>`);
    }
    const rendered = text(tree);
    const texts = rejectedText(fixture.typemark);
    for (const value of texts) assert.ok(rendered.includes(value), `${fixture.name}: ${JSON.stringify(value)} is not rendered as text`);
    if (texts.length > 0) withRejectedText += 1;
  }
  assert.ok(withRejectedText > 0);
  t.diagnostic(`${invalidFixtures.length} of ${invalidFixtures.length} invalid fixtures rendered without throwing; ${withRejectedText} show rejected HTML or frontmatter as text`);
});

test("a destination the core rejected is never a link or image source", (t) => {
  let checked = 0;
  for (const fixture of invalidFixtures) {
    const destinations = rejected(fixture.typemark);
    if (destinations.length === 0) continue;
    checked += 1;
    const tree = canonical(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, renderInvalid: true })));
    for (const element of elements(withoutImagePreloads(tree))) {
      for (const [name, value] of element.attributes) {
        if (name === "href" || name === "src") assert.ok(!destinations.includes(value), `${fixture.name}: ${name}="${value}"`);
      }
    }
    for (const element of elements(tree)) assert.ok(!element.attributes.some(([, value]) => value.toLowerCase().startsWith("javascript:")), fixture.name);
  }
  assert.ok(checked > 0);
  t.diagnostic(`${checked} invalid fixtures have rejected destinations`);
});
