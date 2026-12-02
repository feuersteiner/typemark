// The renderer tells server from client by the `browser` export condition,
// through the `#environment` import of package.json, never by looking for a
// global `window`. With a global `window` and `document` defined, as a
// global jsdom setup or a polyfill would, server rendering still renders
// the whole document, the deepest one the core produces included, with and
// without overrides.

import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { Component } from "svelte";
import { defaultComponents } from "@typemark/svelte";
import { coldDocuments } from "./cold/documents.ts";
import Wrap from "./components/Wrap.svelte";
import { assertSameHtml, renderHtml, validFixtures } from "./support.ts";

const globals = globalThis as Record<string, unknown>;
const dom = new JSDOM("<!doctype html><html><body></body></html>");
globals.window = dom.window;
globals.document = dom.window.document;

type AnyComponent = (internals: unknown, props: Record<string, unknown>) => unknown;
const quoteOverride: AnyComponent = (internals, props) => (Wrap as unknown as AnyComponent)(internals, { component: defaultComponents["block-quote"], props });

test("with a global window, server rendering still renders every valid fixture", () => {
  assert.equal(typeof globals.window, "object");
  for (const fixture of validFixtures) assertSameHtml(renderHtml(fixture.typemark), fixture.html ?? "", fixture.name);
});

test("with a global window, server rendering still renders the deepest documents the core produces, with and without overrides", async () => {
  const deep = (await coldDocuments()).filter((d) => d.group === "generated");
  assert.ok(deep.length > 0);
  for (const document of deep) {
    const plain = renderHtml(document.typemark);
    assert.ok(!plain.replace(/<!--[^]*?-->/g, "").includes('<article class="typemark-document"></article>'));
    assertSameHtml(plain, document.expected, document.name);
    const overridden = renderHtml(document.typemark, { components: { "block-quote": quoteOverride as unknown as Component<never> } as never });
    assertSameHtml(overridden, document.expected, `${document.name}, block quotes overridden`);
  }
});
