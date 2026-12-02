// Test support: the conformance fixtures, server rendering, and Svelte's
// serializer for the comparison of rendered HTML (html-compare.ts).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { render } from "svelte/server";
import type { Typemark as Tree } from "typemark";
import { Typemark, type Overrides } from "@typemark/svelte";
import { compareHtml, type Framework, type Rule } from "./html-compare.ts";

// Svelte reports mistakes (in development builds, which the client tests
// use) with console.error and console.warn: every test must leave both
// silent.
const reported: string[] = [];
console.error = (...args: unknown[]) => void reported.push(format(...args));
console.warn = (...args: unknown[]) => void reported.push(format(...args));
afterEach(() => {
  const messages = reported.splice(0);
  assert.deepEqual(messages, [], "Svelte reported an error or warning");
});

/** Returns and forgets what Svelte has reported, for a test that provokes a failure on purpose. */
export function takeReports(): string[] {
  return reported.splice(0);
}

const repository = new URL("../../../", import.meta.url);
const indexUrl = new URL("tests/conformance/index.json", repository);

/** The repository's directory, and the package's. */
export const repoDir = fileURLToPath(repository);
export const packageDir = fileURLToPath(new URL("../", import.meta.url));

/** The repository's spec directory. */
export const specDir = new URL("spec/", repository);

export interface Fixture {
  readonly name: string;
  readonly typemark: Tree;
  /** Whether the document has no error (spec section 16), so it has HTML. */
  readonly valid: boolean;
  /** The expected HTML, which exists exactly for valid fixtures. */
  readonly html: string | null;
}

interface Index {
  root: string;
  options: Record<string, unknown>;
  rules: Record<string, { valid: string[]; invalid: string[] }>;
}

function loadFixtures(): Fixture[] {
  const index = JSON.parse(readFileSync(indexUrl, "utf8")) as Index;
  const root = new URL(`${index.root}/`, indexUrl);
  const names = new Set<string>(Object.keys(index.options));
  for (const rule of Object.values(index.rules)) for (const name of [...rule.valid, ...rule.invalid]) names.add(name);
  return [...names].sort().map((name) => {
    const typemark = JSON.parse(readFileSync(new URL(`${name}.json`, root), "utf8")) as Tree;
    const htmlPath = fileURLToPath(new URL(`${name}.html`, root));
    const html = existsSync(htmlPath) ? readFileSync(htmlPath, "utf8") : null;
    return { name, typemark, valid: !typemark.diagnostics.some((d) => d.severity === "error"), html };
  });
}

/** Every fixture that tests/conformance/index.json lists, by name. */
export const fixtures: readonly Fixture[] = loadFixtures();
export const validFixtures = fixtures.filter((fixture) => fixture.valid);
export const invalidFixtures = fixtures.filter((fixture) => !fixture.valid);

/** Server-renders a document with `svelte/server` and returns the body. */
export function renderHtml(typemark: Tree, options: { components?: Overrides; renderInvalid?: boolean } = {}): string {
  return render(Typemark, { props: { typemark, ...options } }).body;
}

/** The node types of spec/tree.schema.json: every definition whose `type` member is a constant. */
export function schemaNodeTypes(): string[] {
  const schema = JSON.parse(readFileSync(new URL("tree.schema.json", specDir), "utf8")) as {
    $defs: Record<string, { properties?: { type?: { const?: unknown } } }>;
  };
  return Object.values(schema.$defs).flatMap((definition) => {
    const type = definition.properties?.type?.const;
    return typeof type === "string" ? [type] : [];
  });
}

/** Svelte's server serializer: `&` and `<` escaped in text, `&`, `"` and `<` in attributes, void elements ending with `/>`. */
const escape = (pattern: RegExp) => (value: string) => value.replace(pattern, (c) => ({ "&": "&amp;", "<": "&lt;", '"': "&quot;" })[c] ?? c);
export const svelte: Framework = { style: { name: "Svelte", text: escape(/[&<]/g), attribute: escape(/[&"<]/g), voidEnd: "/>" }, imagePreloads: false };

/** Asserts that Svelte's server HTML is the expected HTML (see html-compare.ts), and returns the rules the comparison needed. */
export function assertSameHtml(actual: string, expected: string, message?: string, options?: { model?: boolean }): Set<Rule> {
  return compareHtml(actual, expected, svelte, message, options);
}

/** The HTML mapping as the spec's own check applies it (spec/check/html.mjs): an independent oracle for trees that are not fixtures. */
export async function specHtml(typemark: Tree): Promise<string> {
  const module = (await import(new URL("check/html.mjs", specDir).href)) as { renderHtml: (typemark: Tree) => string };
  return module.renderHtml(typemark);
}
