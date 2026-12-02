// In a headless DOM (jsdom), with the components compiled for the browser:
// mounting builds the same DOM as the expected HTML, and hydrating the server
// output keeps the server's nodes, with no hydration mismatch. The task
// input has the `checked` attribute that the HTML has.

import { window } from "./dom-globals.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { flushSync, mount, unmount, type Component } from "svelte";
import { Typemark } from "@typemark/svelte";
import { tally, type Rule } from "../html-compare.ts";
import { packageDir, validFixtures } from "../support.ts";
import { hydrateAndCompare, mountAndCompare, serverRender } from "./support.ts";

test("the components are compiled for the browser here", () => {
  assert.ok(import.meta.resolve("svelte").endsWith("/index-client.js"));
});

test("mounting builds the expected DOM for every valid fixture", (t) => {
  const results: Set<Rule>[] = validFixtures.map((fixture) => mountAndCompare(fixture.typemark, fixture.html ?? "", fixture.name));
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} match; ${tally(results)}`);
});

test("hydrating the server output of every valid fixture keeps its nodes and the expected DOM", (t) => {
  const rendered = serverRender(Object.fromEntries(validFixtures.map((fixture) => [fixture.name, fixture.typemark])));
  const results = validFixtures.map((fixture) => hydrateAndCompare(fixture.typemark, rendered[fixture.name] ?? "", fixture.html ?? "", fixture.name));
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} match; ${tally(results)}`);
});

test("a mounted task input has the checked attribute exactly when the item is checked", () => {
  let inputs = 0;
  for (const fixture of validFixtures.filter((f) => f.html?.includes("typemark-task"))) {
    const target = window.document.createElement("div");
    const component = mount(Typemark, { target, props: { typemark: fixture.typemark } });
    flushSync();
    const expected = window.document.createElement("div");
    expected.innerHTML = fixture.html ?? "";
    const want = [...expected.querySelectorAll("input.typemark-task")].map((input) => input.hasAttribute("checked"));
    const got = [...target.querySelectorAll("input")];
    assert.deepEqual(got.map((input) => input.hasAttribute("checked")), want, fixture.name);
    assert.deepEqual(got.map((input) => input.checked), want, fixture.name);
    inputs += got.length;
    void unmount(component);
  }
  assert.ok(inputs > 0);
});

test("with checked={...} instead of defaultChecked, Svelte's client sets only the property, not the attribute", async () => {
  const dir = path.join(packageDir, "build", "checked");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "Checked.svelte");
  writeFileSync(file, '<script>let { on } = $props();</script>\n\n<input type="checkbox" checked={on} disabled />\n');
  const Checked = ((await import(pathToFileURL(file).href)) as { default: Component<{ on: boolean }> }).default;
  const target = window.document.createElement("div");
  const component = mount(Checked, { target, props: { on: true } });
  flushSync();
  const input = target.querySelector("input");
  assert.ok(input);
  assert.equal(input.checked, true);
  assert.equal(input.hasAttribute("checked"), false);
  void unmount(component);
});
