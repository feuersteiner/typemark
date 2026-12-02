// A tree that the core did not produce, with a link and an image for every
// destination of destinations.ts and no diagnostics, and the check that each
// `href` and `src` is there with exactly the destination or not there at all.

import assert from "node:assert/strict";
import type { Block, Inline, Typemark as Tree } from "typemark";
import { documentOf, quotes } from "./deepest.ts";
import { DESTINATIONS } from "./destinations.ts";
import { elements, type Canonical } from "./html-compare.ts";

const range = { start: "0", end: "0" };

/** The tree, its paragraph inside `depth` block quotes. */
export function destinationTree(depth = 0): Tree {
  const children: Inline[] = DESTINATIONS.flatMap(([destination]): Inline[] => [
    { type: "link", range, destination, title: null, children: [{ type: "text", range, value: "link" }] },
    { type: "image", range, src: destination, alt: "image", width: null, height: null },
  ]);
  const paragraph: Block = { type: "paragraph", range, children };
  return documentOf([quotes(depth, paragraph)]);
}

/** Asserts that exactly the allowed destinations are there, with their exact value. */
export function checkDestinations(rendered: Canonical[]): void {
  const all = [...elements(rendered)];
  const links = all.filter((e) => e.tag === "a");
  const images = all.filter((e) => e.tag === "img");
  assert.equal(links.length, DESTINATIONS.length);
  assert.equal(images.length, DESTINATIONS.length);
  DESTINATIONS.forEach(([destination, link, image], i) => {
    assert.equal(links[i]?.attributes.find(([name]) => name === "href")?.[1], link ? destination : undefined, `href ${JSON.stringify(destination)}`);
    assert.equal(images[i]?.attributes.find(([name]) => name === "src")?.[1], image ? destination : undefined, `src ${JSON.stringify(destination)}`);
  });
}
