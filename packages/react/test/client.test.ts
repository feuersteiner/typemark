// In a headless DOM (jsdom), rendering on the client builds the same DOM as
// the expected HTML, and hydrating the server output matches it without a
// recoverable error.

import { window } from "./dom-globals.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { Typemark } from "@typemark/react";
import { canonical, canonicalChildren, tolerateTableWhitespaceWarning, validFixtures, withoutImagePreloads } from "./support.js";

tolerateTableWhitespaceWarning();

test("client rendering builds the expected DOM for every valid fixture", async () => {
  for (const fixture of validFixtures) {
    const container = window.document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Typemark, { typemark: fixture.typemark })));
    assert.deepEqual(canonicalChildren(container.childNodes), canonical(fixture.html ?? ""), fixture.name);
    await act(async () => root.unmount());
  }
});

test("hydrating the server output of every valid fixture keeps the expected DOM", async () => {
  for (const fixture of validFixtures) {
    const element = createElement(Typemark, { typemark: fixture.typemark });
    const container = window.document.createElement("div");
    container.innerHTML = renderToString(element);
    const errors: unknown[] = [];
    const root = await act(async () => hydrateRoot(container, element, { onRecoverableError: (error) => void errors.push(error) }));
    assert.deepEqual(errors, [], fixture.name);
    assert.deepEqual(withoutImagePreloads(canonicalChildren(container.childNodes)), canonical(fixture.html ?? ""), fixture.name);
    await act(async () => root.unmount());
  }
});
