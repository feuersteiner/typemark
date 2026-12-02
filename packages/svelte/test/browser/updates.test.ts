// On the client: a new `typemark` updates the rendering in place, a new
// `components` creates the renderer again, and a document deeper than
// CLIENT_DEPTH_LIMIT without overrides is written straight into the DOM
// (dom.ts), which gives the same DOM as the components for every valid
// fixture. Links and images keep only the destinations REF-1 allows on both
// paths.

import { window } from "./dom-globals.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { flushSync, hydrate, mount, unmount, type Component } from "svelte";
import { CLIENT_DEPTH_LIMIT, renderDepth, Typemark, defaultComponents } from "@typemark/svelte";
import Host from "../components/Host.svelte";
import Wrap from "../components/Wrap.svelte";
import { canonicalChildren, compareNodes } from "../html-compare.ts";
import { fixtures, validFixtures } from "../support.ts";
import { checkDestinations, destinationTree } from "../destination-tree.ts";
import { fillDocument } from "../../dist/dom.js";
import { serverRender } from "./support.ts";

type HostExports = { set: (next: Record<string, unknown>) => void };

test("a new typemark updates the rendering in place; a document with errors renders nothing, then a valid one again", (t) => {
  const target = window.document.createElement("div");
  const host = mount(Host as unknown as Component<Record<string, never>, HostExports>, { target, props: {} });
  let article: Element | null = null;
  let updates = 0;
  let inPlace = 0;
  for (const fixture of [...fixtures, ...fixtures.slice().reverse()]) {
    host.set({ typemark: fixture.typemark });
    flushSync();
    updates += 1;
    if (fixture.valid) {
      compareNodes(target.childNodes, fixture.html ?? "", fixture.name);
      const now = target.querySelector("article");
      if (article !== null) {
        assert.equal(now, article, `${fixture.name}: the article was replaced`);
        inPlace += 1;
      }
      article = now;
    } else {
      assert.deepEqual(canonicalChildren(target.childNodes), [], fixture.name);
      article = null;
    }
  }
  void unmount(host);
  t.diagnostic(`${updates} updates of typemark, ${inPlace} of them from one valid document to another, in place`);
});

test("renderInvalid can be switched on and off", () => {
  const invalid = fixtures.find((f) => !f.valid);
  assert.ok(invalid);
  const target = window.document.createElement("div");
  const host = mount(Host as unknown as Component<Record<string, never>, HostExports>, { target, props: {} });
  host.set({ typemark: invalid.typemark });
  flushSync();
  assert.deepEqual(canonicalChildren(target.childNodes), []);
  host.set({ renderInvalid: true });
  flushSync();
  assert.ok(target.querySelector("article"));
  host.set({ renderInvalid: false });
  flushSync();
  assert.deepEqual(canonicalChildren(target.childNodes), []);
  void unmount(host);
});

test("a new components creates the renderer again, and the overrides apply", () => {
  const fixture = validFixtures.find((f) => f.html?.includes("typemark-bold"));
  assert.ok(fixture);
  const target = window.document.createElement("div");
  const host = mount(Host as unknown as Component<Record<string, never>, HostExports>, { target, props: {} });
  host.set({ typemark: fixture.typemark });
  flushSync();
  const before = target.querySelector("article");
  let calls = 0;
  type AnyComponent = (internals: unknown, props: Record<string, unknown>) => unknown;
  const bold: AnyComponent = (internals, props) => {
    calls += 1;
    return (Wrap as unknown as AnyComponent)(internals, { component: defaultComponents.bold, props });
  };
  host.set({ components: { bold } });
  flushSync();
  const after = target.querySelector("article");
  assert.notEqual(after, before);
  assert.ok(calls > 0);
  compareNodes(target.childNodes, fixture.html ?? "", fixture.name);
  void unmount(host);
});

test("written straight into the DOM, every valid fixture is its expected HTML", () => {
  for (const fixture of validFixtures) {
    const container = window.document.createElement("div");
    const article = window.document.createElement("article");
    article.setAttribute("class", "typemark-document");
    container.append(article, window.document.createTextNode("\n"));
    fillDocument(article, fixture.typemark.document, new Set());
    compareNodes(container.childNodes, fixture.html ?? "", fixture.name);
  }
});

test("hydrating a document deeper than the client's limit replaces the server's nodes with the same DOM", () => {
  const typemark = destinationTree(CLIENT_DEPTH_LIMIT);
  const html = serverRender({ deep: typemark }).deep ?? "";
  const target = window.document.createElement("div");
  target.innerHTML = html;
  const before = target.querySelector("article");
  const expected = canonicalChildren(target.childNodes);
  const component = hydrate(Typemark, { target, props: { typemark } });
  flushSync();
  assert.ok(before !== null && target.querySelector("article") !== before);
  assert.deepEqual(canonicalChildren(target.childNodes), expected);
  void unmount(component);
});

test("on the client, through the components and written straight into the DOM, links and images keep only the allowed destinations, with their exact value", () => {
  const shallow = destinationTree();
  const deep = destinationTree(CLIENT_DEPTH_LIMIT);
  assert.ok(renderDepth(shallow.document, new Set()) <= CLIENT_DEPTH_LIMIT);
  assert.ok(renderDepth(deep.document, new Set()) > CLIENT_DEPTH_LIMIT);
  for (const typemark of [shallow, deep]) {
    const target = window.document.createElement("div");
    const component = mount(Typemark, { target, props: { typemark } });
    flushSync();
    checkDestinations(canonicalChildren(target.childNodes));
    void unmount(component);
  }
});
