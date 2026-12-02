// A tree that the core did not produce, with links and images to
// destinations of every kind and no diagnostics, and the check that only
// those whose scheme REF-1 allows (links: https and mailto; images: https;
// or no scheme, a relative path) became a live `href` or `src`.

import assert from "node:assert/strict";
import type { Block, Inline, Typemark as Tree } from "typemark";
import { documentOf, quotes } from "./deepest.ts";
import type { Canonical, CanonicalElement } from "./html-compare.ts";
import { elements } from "./html-compare.ts";

const range = { start: "0", end: "0" };
export const links: [string, boolean][] = [
  ["https://example.com/", true],
  ["HTTPS://example.com/", true],
  ["mailto:someone@example.com", true],
  ["docs/a.tmd", true],
  ["./a:b.tmd", true],
  ["#top", true],
  ["javascript:alert(1)", false],
  ["JavaScript:alert(1)", false],
  ["data:text/html,<b>x</b>", false],
  ["vbscript:msgbox", false],
  ["http://example.com/", false],
  ["file:///etc/passwd", false],
  ["a:b", false],
];
export const images: [string, boolean][] = [
  ["https://example.com/i.png", true],
  ["images/i.png", true],
  ["mailto:someone@example.com", false],
  ["javascript:alert(1)", false],
  ["data:image/png;base64,AAAA", false],
];

/** The tree, its paragraph inside `depth` block quotes. */
export function hostileTree(depth = 0): Tree {
  const children: Inline[] = [
    ...links.map(([destination]): Inline => ({ type: "link", range, destination, title: null, children: [{ type: "text", range, value: destination }] })),
    ...images.map(([src]): Inline => ({ type: "image", range, src, alt: src, width: null, height: null })),
  ];
  const paragraph: Block = { type: "paragraph", range, children };
  return documentOf([quotes(depth, paragraph)]);
}

/** Asserts that exactly the allowed destinations are live. */
export function checkDestinations(tree: Canonical[]): void {
  const all: CanonicalElement[] = [...elements(tree)];
  const anchors = all.filter((e) => e.tag === "a");
  assert.equal(anchors.length, links.length);
  anchors.forEach((anchor, i) => {
    const [destination, allowed] = links[i] ?? ["", false];
    assert.equal(anchor.attributes.find(([name]) => name === "href")?.[1], allowed ? destination : undefined, destination);
  });
  const imgs = all.filter((e) => e.tag === "img");
  assert.equal(imgs.length, images.length);
  imgs.forEach((img, i) => {
    const [src, allowed] = images[i] ?? ["", false];
    assert.equal(img.attributes.find(([name]) => name === "src")?.[1], allowed ? src : undefined, src);
  });
}
