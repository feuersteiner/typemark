// Whether a destination is valid is the core's verdict, which reaches the
// renderer through the diagnostics. A tree that the core did not produce
// can have none, so the renderer also keeps a link's `href` or an image's
// `src` only when allowedDestination allows it. Every destination of
// test/destinations.ts is rendered as a link and as an image, on the server
// and on the client, and the attribute must be there, with exactly that
// value, or not be there at all.

import { window } from "./dom-globals.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { Inline, Typemark as Tree } from "typemark";
import { allowedDestination, Typemark } from "@typemark/react";
import { documentOf } from "./deepest.js";
import { DESTINATIONS } from "./destinations.js";
import { canonical, canonicalChildren, elements, type Canonical } from "./html-compare.js";

const range = { start: "0", end: "0" };

function tree(): Tree {
  const children: Inline[] = DESTINATIONS.flatMap(([destination]): Inline[] => [
    { type: "link", range, destination, title: null, children: [{ type: "text", range, value: "link" }] },
    { type: "image", range, src: destination, alt: "image", width: null, height: null },
  ]);
  return documentOf([{ type: "paragraph", range, children }]);
}

function check(rendered: Canonical[]): void {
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

test("allowedDestination keeps exactly the destinations it should", () => {
  for (const [destination, link, image] of DESTINATIONS) {
    assert.equal(allowedDestination(destination, "link"), link, `link ${JSON.stringify(destination)}`);
    assert.equal(allowedDestination(destination, "image"), image, `image ${JSON.stringify(destination)}`);
  }
});

test("on the server, links and images keep only the allowed destinations, with their exact value", () => {
  check(canonical(renderToStaticMarkup(createElement(Typemark, { typemark: tree() }))));
});

test("on the client, links and images keep only the allowed destinations, with their exact value", async () => {
  const container = window.document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Typemark, { typemark: tree() })));
  check(canonicalChildren(container.childNodes));
  await act(async () => root.unmount());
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
  assert.deepEqual(seen, DESTINATIONS.flatMap(([destination, link, image]): [string, boolean][] => [[destination, !link], [destination, !image]]));
});
