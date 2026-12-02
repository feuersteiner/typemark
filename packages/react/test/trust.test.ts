// Whether a destination is valid is the core's verdict, which reaches the
// renderer through the diagnostics. A tree that the core did not produce
// can have none, so the renderer also keeps every link and image whose
// destination has a scheme that REF-1 does not allow (links: https and
// mailto; images: https; or no scheme, a relative path) from becoming a
// live `href` or `src`.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Inline, Typemark as Tree } from "typemark";
import { Typemark } from "@typemark/react";
import { documentOf } from "./deepest.js";
import { canonical, elements } from "./html-compare.js";

const range = { start: "0", end: "0" };
const links: [string, boolean][] = [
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
const images: [string, boolean][] = [
  ["https://example.com/i.png", true],
  ["images/i.png", true],
  ["mailto:someone@example.com", false],
  ["javascript:alert(1)", false],
  ["data:image/png;base64,AAAA", false],
];

function tree(): Tree {
  const children: Inline[] = [
    ...links.map(([destination]): Inline => ({ type: "link", range, destination, title: null, children: [{ type: "text", range, value: destination }] })),
    ...images.map(([src]): Inline => ({ type: "image", range, src, alt: src, width: null, height: null })),
  ];
  return documentOf([{ type: "paragraph", range, children }]);
}

test("a tree with no diagnostics links only to destinations whose scheme REF-1 allows", () => {
  const html = renderToStaticMarkup(createElement(Typemark, { typemark: tree() }));
  const all = [...elements(canonical(html))];
  const anchors = all.filter((e) => e.tag === "a");
  assert.equal(anchors.length, links.length);
  anchors.forEach((anchor, i) => {
    const [destination, allowed] = links[i] ?? ["", false];
    const href = anchor.attributes.find(([name]) => name === "href")?.[1];
    assert.equal(href, allowed ? destination : undefined, destination);
  });
  const imgs = all.filter((e) => e.tag === "img");
  assert.equal(imgs.length, images.length);
  imgs.forEach((img, i) => {
    const [src, allowed] = images[i] ?? ["", false];
    assert.equal(img.attributes.find(([name]) => name === "src")?.[1], allowed ? src : undefined, src);
  });
  assert.ok(!html.toLowerCase().includes('href="javascript'));
});

test("the link and image components are told which destinations are left out", () => {
  const seen: [string, boolean][] = [];
  const components = {
    link: ({ node, rejected }: { node: { destination: string }; rejected: boolean }) => {
      seen.push([node.destination, rejected]);
      return null;
    },
    image: ({ node, rejected }: { node: { src: string }; rejected: boolean }) => {
      seen.push([node.src, rejected]);
      return null;
    },
  };
  renderToStaticMarkup(createElement(Typemark, { typemark: tree(), components }));
  assert.deepEqual(seen, [...links, ...images].map(([destination, allowed]) => [destination, !allowed]));
});
