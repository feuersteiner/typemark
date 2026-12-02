// With no overrides, the server-rendered output of every valid fixture is
// the fixture's expected HTML (spec section 17).

import assert from "node:assert/strict";
import { test } from "node:test";
import { tally, type Rule } from "./html-compare.ts";
import { assertSameHtml, fixtures, renderHtml, validFixtures } from "./support.ts";

test("the fixtures have HTML exactly when they are valid", () => {
  assert.ok(validFixtures.length > 0);
  for (const fixture of fixtures) assert.equal(fixture.html !== null, fixture.valid, fixture.name);
});

test("every valid fixture renders to its expected HTML with svelte/server", (t) => {
  const results: Set<Rule>[] = [];
  for (const fixture of validFixtures) results.push(assertSameHtml(renderHtml(fixture.typemark), fixture.html ?? "", fixture.name));
  const bytes = results.filter((rules) => rules.size === 0).length;
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} valid fixtures match: ${bytes} byte for byte, ${validFixtures.length - bytes} after normalization; ${tally(results)}`);
});
