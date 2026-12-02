// The deepest documents the core can produce render on the client, mounted
// and hydrated: the fixtures at the nesting limits, and a tree with every
// limit at once, checked against the spec's own HTML mapping
// (spec/check/html.mjs). How far beyond the limits mounting still renders
// correctly is measured and reported: Svelte's client runtime uses stack in
// proportion to the nesting.

import "./dom-globals.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Typemark as Tree } from "typemark";
import { deepest, deepParagraph, documentOf, emphasis, lists, nesting, quotes } from "../deepest.ts";
import { specHtml, takeReports, validFixtures } from "../support.ts";
import { hydrateAndCompare, mountAndCompare, serverRender } from "./support.ts";

/** The core's limits (spec MD-10, MD-11, MD-13): 64 nested block containers, inline height 64. */
const LIMIT = 64;

test("the fixtures at the nesting limits mount and hydrate", (t) => {
  const atLimits = validFixtures.filter((fixture) => {
    const { blocks, inline } = nesting(fixture.typemark);
    return blocks === LIMIT || inline === LIMIT;
  });
  assert.ok(atLimits.length > 0);
  const rendered = serverRender(Object.fromEntries(atLimits.map((fixture) => [fixture.name, fixture.typemark])));
  for (const fixture of atLimits) {
    mountAndCompare(fixture.typemark, fixture.html ?? "", fixture.name);
    hydrateAndCompare(fixture.typemark, rendered[fixture.name] ?? "", fixture.html ?? "", fixture.name);
  }
  t.diagnostic(`at the limits: ${atLimits.map((fixture) => fixture.name).join(", ")}`);
});

test("a tree at every limit at once mounts and hydrates as the spec's mapping says", async () => {
  const tree = deepest();
  assert.deepEqual(nesting(tree), { blocks: LIMIT, inline: LIMIT });
  const expected = await specHtml(tree);
  mountAndCompare(tree, expected, "every limit at once");
  hydrateAndCompare(tree, serverRender({ tree }).tree ?? "", expected, "every limit at once");
});

test("how far beyond the limits mounting renders correctly, with the other limits reached", async (t) => {
  const shapes: [string, (n: number) => Tree][] = [
    ["inline spans inside 64 block quotes", (n) => documentOf([quotes(LIMIT, { ...deepParagraph(), children: [emphasis(n - 1)] })])],
    ["block quotes around a paragraph at the inline limit", (n) => documentOf([quotes(n, deepParagraph())])],
    ["lists around a paragraph at the inline limit", (n) => documentOf([lists(n % 2 === 0 ? n : n + 1, deepParagraph(), true)])],
  ];
  const cap = 400;
  const step = 4;
  for (const [name, make] of shapes) {
    let failure: number | null = null;
    for (let n = LIMIT; n <= cap && failure === null; n += step) {
      const tree = make(n);
      try {
        mountAndCompare(tree, await specHtml(tree));
      } catch {
        failure = n;
        takeReports();
      }
    }
    assert.ok((failure ?? Infinity) > LIMIT, name);
    t.diagnostic(`${name}: ${failure === null ? `correct at every ${step}th level up to ${cap}` : `correct at ${failure - step}, first wrong at ${failure} (checked every ${step}th level)`}; the core's limit is ${LIMIT}`);
  }
});
