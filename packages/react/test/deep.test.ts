// The deepest documents the core can produce render on the server and on
// the client: the fixtures at the nesting limits, and a tree with every
// limit at once, checked against the spec's own HTML mapping
// (spec/check/html.mjs). How far beyond the limits React still renders
// correctly is measured and reported.

import { window } from "./dom-globals.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Typemark as Tree } from "typemark";
import { Typemark } from "@typemark/react";
import { deepest, deepParagraph, documentOf, emphasis, lists, nesting, quotes } from "./deepest.js";
import { compareNodes } from "./html-compare.js";
import { assertSameHtml, specHtml, takeTableWarnings, validFixtures } from "./support.js";

/** The core's limits (spec MD-10, MD-11, MD-13): 64 nested block containers, inline height 64. */
const LIMIT = 64;

async function renderAll(typemark: Tree, expected: string, name: string): Promise<void> {
  const element = createElement(Typemark, { typemark });
  assertSameHtml(renderToStaticMarkup(element), expected, name);
  const mounted = window.document.createElement("div");
  const root = createRoot(mounted);
  await act(async () => root.render(element));
  compareNodes(mounted.childNodes, expected, name);
  await act(async () => root.unmount());
  const hydrated = window.document.createElement("div");
  hydrated.innerHTML = renderToString(element);
  const errors: unknown[] = [];
  const again = await act(async () => hydrateRoot(hydrated, element, { onRecoverableError: (error) => void errors.push(error) }));
  assert.deepEqual(errors, [], name);
  compareNodes(hydrated.childNodes, expected, name, { imagePreloads: true });
  await act(async () => again.unmount());
  takeTableWarnings();
}

test("the fixtures at the nesting limits render on the server and the client", async (t) => {
  const measured = validFixtures.map((fixture) => ({ fixture, ...nesting(fixture.typemark) }));
  const blocks = Math.max(...measured.map((m) => m.blocks));
  const inline = Math.max(...measured.map((m) => m.inline));
  assert.equal(blocks, LIMIT, "some valid fixture nests block containers to the limit");
  assert.equal(inline, LIMIT, "some valid fixture nests inline content to the limit");
  const deepest = measured.filter((m) => m.blocks === LIMIT || m.inline === LIMIT);
  for (const { fixture } of deepest) await renderAll(fixture.typemark, fixture.html ?? "", fixture.name);
  t.diagnostic(`at the limits: ${deepest.map((m) => m.fixture.name).join(", ")}`);
});

test("a tree at every limit at once renders as the spec's mapping says, on the server and the client", async () => {
  const tree = deepest();
  assert.deepEqual(nesting(tree), { blocks: LIMIT, inline: LIMIT });
  await renderAll(tree, await specHtml(tree), "every limit at once");
});

/**
 * The first nesting, from the limit up to `cap` in steps of `step`, that
 * `check` rejects (it throws when the rendering is wrong or fails), or null.
 */
async function firstFailure(make: (n: number) => Tree, check: (tree: Tree, expected: string) => Promise<void>, cap: number, step: number): Promise<number | null> {
  for (let n = LIMIT; n <= cap; n += step) {
    const tree = make(n);
    try {
      await check(tree, await specHtml(tree));
    } catch {
      return n;
    }
  }
  return null;
}

test("how far beyond the limits React renders correctly, with the other limits reached", async (t) => {
  const shapes: [string, (n: number) => Tree][] = [
    ["inline spans inside 64 block quotes", (n) => documentOf([quotes(LIMIT, { ...deepParagraph(), children: [emphasis(n - 1)] })])],
    ["block quotes around a paragraph at the inline limit", (n) => documentOf([quotes(n, deepParagraph())])],
    ["lists around a paragraph at the inline limit", (n) => documentOf([lists(n % 2 === 0 ? n : n + 1, deepParagraph(), true)])],
  ];
  const server = async (tree: Tree, expected: string) => void assertSameHtml(renderToStaticMarkup(createElement(Typemark, { typemark: tree })), expected);
  const client = async (tree: Tree, expected: string) => {
    const container = window.document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => root.render(createElement(Typemark, { typemark: tree })));
      compareNodes(container.childNodes, expected);
    } finally {
      await act(async () => root.unmount());
    }
  };
  const cap = 400;
  const step = 8;
  for (const [name, make] of shapes) {
    const onServer = await firstFailure(make, server, cap, step);
    const onClient = await firstFailure(make, client, cap, step);
    assert.ok((onServer ?? Infinity) > LIMIT && (onClient ?? Infinity) > LIMIT, name);
    const say = (n: number | null) => (n === null ? `correct at every ${step}th level up to ${cap}` : `first wrong at ${n} (checked every ${step}th level)`);
    t.diagnostic(`${name}: server ${say(onServer)}; client ${say(onClient)}; the core's limit is ${LIMIT}`);
  }
});

