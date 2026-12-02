// There is exactly one component per node type of the schema, plus the five
// parts of the HTML mapping that are not a node, and together they produce
// every class of the expected HTML.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultComponents, Typemark } from "@typemark/react";
import { canonical, elements, withoutImagePreloads } from "./html-compare.js";
import { schemaNodeTypes, validFixtures } from "./support.js";

const WRAPPERS = ["properties", "table", "table-row", "table-cell", "task"];

test("every node type of the schema has a component, and every component is a node type or a wrapper", () => {
  const nodeTypes = schemaNodeTypes();
  assert.ok(nodeTypes.length > 0);
  const names = Object.keys(defaultComponents);
  assert.deepEqual(nodeTypes.filter((type) => !names.includes(type)), [], "node types without a component");
  assert.deepEqual(names.filter((name) => !nodeTypes.includes(name) && !WRAPPERS.includes(name)), [], "components that are neither");
  assert.equal(names.length, new Set(names).size);
  for (const name of names) assert.equal(typeof defaultComponents[name as keyof typeof defaultComponents], "function", name);
});

function classes(html: string): Set<string> {
  const found = new Set<string>();
  for (const element of elements(canonical(html))) {
    for (const [name, value] of element.attributes) if (name === "class") for (const c of value.split(" ")) found.add(c);
  }
  return found;
}

test("every class of the expected HTML is produced, and nothing else", () => {
  const expected = new Set<string>();
  const produced = new Set<string>();
  for (const fixture of validFixtures) {
    for (const c of classes(fixture.html ?? "")) expected.add(c);
    for (const c of classes(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark })))) produced.add(c);
  }
  assert.ok(expected.size > 0);
  assert.deepEqual([...produced].sort(), [...expected].sort());
});

test("every element rendered has a typemark class and no inline style", () => {
  for (const fixture of validFixtures) {
    const tree = withoutImagePreloads(canonical(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark }))));
    for (const element of elements(tree)) {
      const names = element.attributes.map(([name]) => name);
      assert.ok(element.attributes.some(([name, value]) => name === "class" && /^typemark-[a-z-]+$/.test(value)), `${fixture.name}: <${element.tag}>`);
      assert.ok(!names.includes("style"), `${fixture.name}: <${element.tag}> has a style`);
    }
  }
});

test("the Typemark component calls no hooks: it runs as a plain function, outside a React render", () => {
  for (const fixture of validFixtures) assert.ok(Array.isArray(Typemark({ typemark: fixture.typemark })), fixture.name);
});

test("overrideLevels must be a positive integer", () => {
  const fixture = validFixtures[0];
  assert.ok(fixture);
  for (const overrideLevels of [0, -1, 2.5, Number.NaN]) {
    assert.throws(() => renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, overrideLevels })), TypeError, String(overrideLevels));
  }
  assert.equal(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, overrideLevels: 9 })), renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark })));
});
