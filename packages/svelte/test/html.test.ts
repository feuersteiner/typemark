// With no overrides, the server-rendered output of every valid fixture is
// the fixture's expected HTML (spec section 17).

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSameHtml, fixtures, renderHtml, validFixtures } from "./support.ts";

test("the fixtures have HTML exactly when they are valid", () => {
  assert.ok(validFixtures.length > 0);
  for (const fixture of fixtures) assert.equal(fixture.html !== null, fixture.valid, fixture.name);
});

test("every valid fixture renders to its expected HTML with svelte/server", (t) => {
  const counts = { bytes: 0, canonical: 0 };
  for (const fixture of validFixtures) {
    counts[assertSameHtml(renderHtml(fixture.typemark), fixture.html ?? "", fixture.name)] += 1;
  }
  assert.equal(counts.bytes + counts.canonical, validFixtures.length);
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} valid fixtures match: ${counts.bytes} byte for byte, ${counts.canonical} after normalization`);
});
