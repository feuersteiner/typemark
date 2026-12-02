// With no overrides, the server-rendered output of every valid fixture is
// the fixture's expected HTML (spec section 17).

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { Typemark } from "@typemark/react";
import { assertSameHtml, fixtures, validFixtures } from "./support.js";

test("the fixtures have HTML exactly when they are valid", () => {
  assert.ok(validFixtures.length > 0);
  for (const fixture of fixtures) assert.equal(fixture.html !== null, fixture.valid, fixture.name);
});

test("every valid fixture renders to its expected HTML with renderToStaticMarkup", (t) => {
  const counts = { bytes: 0, canonical: 0 };
  for (const fixture of validFixtures) {
    const html = renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark }));
    counts[assertSameHtml(html, fixture.html ?? "", fixture.name)] += 1;
  }
  assert.equal(counts.bytes + counts.canonical, validFixtures.length);
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} valid fixtures match: ${counts.bytes} byte for byte, ${counts.canonical} after normalization`);
});

test("every valid fixture renders to its expected HTML with renderToString", () => {
  for (const fixture of validFixtures) {
    const html = renderToString(createElement(Typemark, { typemark: fixture.typemark }));
    assertSameHtml(html, fixture.html ?? "", fixture.name);
  }
});
