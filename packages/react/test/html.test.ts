// With no overrides, the server-rendered output of every valid fixture is
// the fixture's expected HTML (spec section 17).

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup, renderToString } from "react-dom/server";
import { Typemark } from "@typemark/react";
import { elements, parse, tally, type Rule } from "./html-compare.js";
import { assertSameHtml, fixtures, validFixtures } from "./support.js";

test("the fixtures have HTML exactly when they are valid", () => {
  assert.ok(validFixtures.length > 0);
  for (const fixture of fixtures) assert.equal(fixture.html !== null, fixture.valid, fixture.name);
});

for (const [name, render] of [
  ["renderToStaticMarkup", renderToStaticMarkup],
  ["renderToString", renderToString],
] as const) {
  test(`every valid fixture renders to its expected HTML with ${name}`, (t) => {
    const results: Set<Rule>[] = [];
    for (const fixture of validFixtures) {
      results.push(assertSameHtml(render(createElement(Typemark, { typemark: fixture.typemark })), fixture.html ?? "", fixture.name));
    }
    const bytes = results.filter((rules) => rules.size === 0).length;
    t.diagnostic(`${validFixtures.length} of ${validFixtures.length} valid fixtures match: ${bytes} byte for byte, ${validFixtures.length - bytes} after normalization; ${tally(results)}`);
  });
}

/** The `href` of every leading image preload, and the `src` of every image, of server output. */
function preloadsAndImages(html: string): { preloads: string[]; images: string[] } {
  const tree = parse(html);
  const preloads: string[] = [];
  for (const node of tree) {
    if (typeof node === "string" || !("tag" in node) || node.tag !== "link") break;
    preloads.push(node.attributes.find(([name]) => name === "href")?.[1] ?? "");
  }
  const images = [...elements(tree)].filter((e) => e.tag === "img").map((e) => e.attributes.find(([name]) => name === "src")?.[1] ?? "");
  return { preloads, images };
}

test("React's server renderer writes one image preload per distinct image source, and only then", (t) => {
  let withImages = 0;
  for (const fixture of validFixtures) {
    const { preloads, images } = preloadsAndImages(renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark })));
    assert.deepEqual(preloads, [...new Set(images)], fixture.name);
    if (images.length > 0) withImages += 1;
  }
  assert.ok(withImages > 0);
  t.diagnostic(`${withImages} valid fixtures have images, and get their preloads`);
});

test("with onHeaders, React's streaming renderer sends the image preloads as a Link header instead", async () => {
  const fixture = validFixtures.find((f) => f.html?.includes("<img"));
  assert.ok(fixture);
  let link = "";
  const stream = await renderToReadableStream(createElement(Typemark, { typemark: fixture.typemark }), { onHeaders: (headers) => void (link = headers.get("Link") ?? "") });
  await stream.allReady;
  const html = await new Response(stream).text();
  const { preloads, images } = preloadsAndImages(html);
  assert.deepEqual(preloads, []);
  for (const src of images) assert.ok(link.includes(`<${src}>`) && link.includes('as="image"'), link);
});
