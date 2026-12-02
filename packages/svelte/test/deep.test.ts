// The deepest documents the core can produce render on the server: the
// fixtures at the nesting limits, and a tree with every limit at once,
// checked against the spec's own HTML mapping (spec/check/html.mjs). How far
// beyond the limits the server still renders correctly is measured and
// reported. test/browser/deep.test.ts does the same on the client.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Typemark as Tree } from "typemark";
import { deepest, deepParagraph, documentOf, emphasis, lists, nesting, quotes } from "./deepest.ts";
import { assertSameHtml, renderHtml, specHtml, validFixtures } from "./support.ts";

/** The core's limits (spec MD-10, MD-11, MD-13): 64 nested block containers, inline height 64. */
const LIMIT = 64;

test("the fixtures at the nesting limits render on the server", (t) => {
  const measured = validFixtures.map((fixture) => ({ fixture, ...nesting(fixture.typemark) }));
  assert.equal(Math.max(...measured.map((m) => m.blocks)), LIMIT, "some valid fixture nests block containers to the limit");
  assert.equal(Math.max(...measured.map((m) => m.inline)), LIMIT, "some valid fixture nests inline content to the limit");
  const atLimits = measured.filter((m) => m.blocks === LIMIT || m.inline === LIMIT);
  for (const { fixture } of atLimits) assertSameHtml(renderHtml(fixture.typemark), fixture.html ?? "", fixture.name);
  t.diagnostic(`at the limits: ${atLimits.map((m) => m.fixture.name).join(", ")}`);
});

test("a tree at every limit at once renders on the server as the spec's mapping says", async () => {
  const tree = deepest();
  assert.deepEqual(nesting(tree), { blocks: LIMIT, inline: LIMIT });
  assertSameHtml(renderHtml(tree), await specHtml(tree), "every limit at once");
});

test("how far beyond the limits the server renders correctly, with the other limits reached", async (t) => {
  const shapes: [string, (n: number) => Tree][] = [
    ["inline spans inside 64 block quotes", (n) => documentOf([quotes(LIMIT, { ...deepParagraph(), children: [emphasis(n - 1)] })])],
    ["block quotes around a paragraph at the inline limit", (n) => documentOf([quotes(n, deepParagraph())])],
    ["lists around a paragraph at the inline limit", (n) => documentOf([lists(n % 2 === 0 ? n : n + 1, deepParagraph(), true)])],
  ];
  const cap = 400;
  const step = 8;
  for (const [name, make] of shapes) {
    let failure: number | null = null;
    for (let n = LIMIT; n <= cap && failure === null; n += step) {
      const tree = make(n);
      try {
        assertSameHtml(renderHtml(tree), await specHtml(tree));
      } catch {
        failure = n;
      }
    }
    assert.ok((failure ?? Infinity) > LIMIT, name);
    t.diagnostic(`${name}: ${failure === null ? `correct at every ${step}th level up to ${cap}` : `first wrong at ${failure} (checked every ${step}th level)`}; the core's limit is ${LIMIT}`);
  }
});
