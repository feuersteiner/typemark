// Every component can be overridden on its own: the override is given every
// node the default would have rendered, typed, with its default children,
// and everything else renders exactly as before.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultComponents, Typemark, type ComponentName, type ComponentProps, type Overrides } from "@typemark/react";
import { fixtures, invalidFixtures } from "./support.js";

const names = Object.keys(defaultComponents) as ComponentName[];

const OPEN = (name: string) => `<typemark-override data-component="${name}">`;
const CLOSE = "</typemark-override>";

/** What each component must be given: its node, or for the five parts that are not a node, what they are about. */
function checkProps(name: ComponentName, props: Record<string, unknown>): void {
  const type = (key: string) => (props[key] as { type?: unknown } | null | undefined)?.type;
  switch (name) {
    case "properties":
      assert.equal(type("section"), "section");
      assert.ok(Array.isArray(props.properties) && props.properties.length > 0);
      break;
    case "table":
      assert.equal(type("section"), "section");
      assert.equal(type("schema"), "schema");
      break;
    case "table-row":
      assert.equal(type("node"), "section");
      assert.equal(type("schema"), "schema");
      break;
    case "table-cell":
      assert.equal(type("declaration"), "field-declaration");
      assert.ok(props.field === null || type("field") === "field");
      break;
    case "task":
      assert.equal(type("node"), "list-item");
      assert.equal(type("list"), "list");
      break;
    default:
      assert.equal(type("node"), name);
  }
}

/** An override that records its props and renders the default inside a marker element. */
function wrapping<K extends ComponentName>(name: K, calls: Record<string, unknown>[]): ComponentType<ComponentProps[K]> {
  const Default = defaultComponents[name] as ComponentType<ComponentProps[K]>;
  return (props: ComponentProps[K]) => {
    calls.push(props as Record<string, unknown>);
    return createElement("typemark-override", { "data-component": name }, createElement(Default, props));
  };
}

/** An override that renders only an empty marker element, in place of the default. */
function replacing(name: ComponentName): ComponentType<never> {
  return () => createElement("typemark-override", { "data-component": name });
}

/**
 * Renders a fixture. The overrides here add up to three levels, but they
 * declare one (overrideLevels), so that the depth limit refuses none of the
 * fixtures and every override is checked on every fixture. That is outside
 * the guarantee that nothing is lost, which the cold tests check; here every
 * output is compared byte for byte, so a loss would fail the test.
 */
function render(fixture: (typeof fixtures)[number], components: Overrides): string {
  return renderToStaticMarkup(createElement(Typemark, { typemark: fixture.typemark, components, renderInvalid: !fixture.valid, overrideLevels: 1 }));
}

/**
 * Removes the `<link rel="preload" as="image">` elements that React writes
 * first for the images it renders (see support.ts): an override that
 * replaces an image's container also removes its preload.
 */
function withoutPreloads(html: string): string {
  return html.replace(/^(?:<link rel="preload" as="image" href="[^"<>]*"\/>)+/, "");
}

/** Replaces every outermost marked span of `html` with an empty marker. */
function replaceMarked(html: string, name: string): string {
  const open = OPEN(name);
  let out = "";
  let depth = 0;
  let i = 0;
  while (i < html.length) {
    if (html.startsWith(open, i)) {
      if (depth === 0) out += open + CLOSE;
      depth += 1;
      i += open.length;
    } else if (depth > 0 && html.startsWith(CLOSE, i)) {
      depth -= 1;
      i += CLOSE.length;
    } else {
      if (depth === 0) out += html[i];
      i += 1;
    }
  }
  assert.equal(depth, 0);
  return out;
}

const defaults = new Map(fixtures.map((fixture) => [fixture.name, render(fixture, {})]));
const allCalls = new Map<ComponentName, number>(names.map((name) => [name, 0]));
{
  const calls = Object.fromEntries(names.map((name) => [name, [] as Record<string, unknown>[]]));
  const all = Object.fromEntries(names.map((name) => [name, wrapping(name, calls[name] ?? [])])) as Overrides;
  for (const fixture of fixtures) render(fixture, all);
  for (const name of names) allCalls.set(name, calls[name]?.length ?? 0);
}

for (const name of names) {
  test(`overriding ${name} changes exactly its rendering`, () => {
    const calls: Record<string, unknown>[] = [];
    const wrapped = { [name]: wrapping(name, calls) } as Overrides;
    const replaced = { [name]: replacing(name) } as Overrides;
    for (const fixture of fixtures) {
      const before = calls.length;
      const html = render(fixture, wrapped);
      const marked = html.split(OPEN(name)).length - 1;
      assert.equal(marked, calls.length - before, fixture.name);
      assert.equal(html.replaceAll(OPEN(name), "").replaceAll(CLOSE, ""), defaults.get(fixture.name), fixture.name);
      assert.equal(withoutPreloads(render(fixture, replaced)), withoutPreloads(replaceMarked(html, name)), fixture.name);
    }
    for (const props of calls) checkProps(name, props);
    assert.ok(calls.length > 0, `${name} is never rendered by any fixture`);
    assert.equal(calls.length, allCalls.get(name), "the same nodes reach the override alone as with every component overridden");
  });
}

test("every component is exercised by a fixture", (t) => {
  const unused = names.filter((name) => (allCalls.get(name) ?? 0) === 0);
  assert.deepEqual(unused, []);
  const calls = Object.fromEntries(names.map((name) => [name, [] as Record<string, unknown>[]]));
  const all = Object.fromEntries(names.map((name) => [name, wrapping(name, calls[name] ?? [])])) as Overrides;
  for (const fixture of fixtures) if (fixture.valid) render(fixture, all);
  const onlyInvalid = names.filter((name) => (calls[name]?.length ?? 0) === 0);
  assert.ok(invalidFixtures.length > 0);
  t.diagnostic(`${names.length - unused.length} of ${names.length} components exercised; only by invalid fixtures (rendered with renderInvalid): ${onlyInvalid.join(", ") || "none"}`);
});
