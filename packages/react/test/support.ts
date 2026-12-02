// Test support: the conformance fixtures, React's serializer for the
// comparison of rendered HTML (html-compare.ts), and React's warnings.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import type { Typemark } from "typemark";
import { compareHtml, type Framework, type Rule } from "./html-compare.js";

/**
 * In development, React's client renderer warns, once per place in the
 * component tree, that a whitespace text node inside `<table>`, `<thead>`,
 * `<tbody>` or `<tr>` "will cause a hydration error". The HTML mapping puts a
 * newline in each of them, and the HTML parser keeps those newlines as text
 * nodes, so the DOM has them and hydration matches: the client tests show
 * both, and that the warning comes only from documents with a table.
 */
export const TABLE_WHITESPACE = /^In HTML, whitespace text nodes cannot be a child of <(table|thead|tbody|tr)>\./;

// React reports mistakes (a missing key, an invalid prop) with
// console.error and console.warn: every test must leave both silent, except
// that the client tests take the table warning above with takeTableWarnings.
const reported: string[] = [];
console.error = (...args: unknown[]) => void reported.push(format(...args));
console.warn = (...args: unknown[]) => void reported.push(format(...args));
afterEach(() => {
  const messages = reported.splice(0);
  assert.deepEqual(messages, [], "React reported an error or warning");
});

/** Removes React's table warnings (TABLE_WHITESPACE) from what has been reported, and returns them. */
export function takeTableWarnings(): string[] {
  const taken = reported.filter((message) => TABLE_WHITESPACE.test(message));
  const rest = reported.filter((message) => !TABLE_WHITESPACE.test(message));
  reported.splice(0, reported.length, ...rest);
  return taken;
}

const repository = new URL("../../../../", import.meta.url);
const indexUrl = new URL("tests/conformance/index.json", repository);

/** The repository's spec directory. */
export const specDir = new URL("spec/", repository);

export interface Fixture {
  readonly name: string;
  readonly typemark: Typemark;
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
    const typemark = JSON.parse(readFileSync(new URL(`${name}.json`, root), "utf8")) as Typemark;
    const htmlPath = fileURLToPath(new URL(`${name}.html`, root));
    const html = existsSync(htmlPath) ? readFileSync(htmlPath, "utf8") : null;
    return { name, typemark, valid: !typemark.diagnostics.some((d) => d.severity === "error"), html };
  });
}

/** Every fixture that tests/conformance/index.json lists, by name. */
export const fixtures: readonly Fixture[] = loadFixtures();
export const validFixtures = fixtures.filter((fixture) => fixture.valid);
export const invalidFixtures = fixtures.filter((fixture) => !fixture.valid);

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

/** React's serializer: `&`, `<`, `>`, `"` and `'` escaped in text and attributes, void elements ending with `/>`. */
const reactEscape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c] ?? c);
export const react: Framework = { style: { name: "React", text: reactEscape, attribute: reactEscape, voidEnd: "/>" }, imagePreloads: true };

/** Asserts that React's server HTML is the expected HTML (see html-compare.ts), and returns the rules the comparison needed. */
export function assertSameHtml(actual: string, expected: string, message?: string, options?: { model?: boolean }): Set<Rule> {
  return compareHtml(actual, expected, react, message, options);
}

/** The HTML mapping as the spec's own check applies it (spec/check/html.mjs): an independent oracle for trees that are not fixtures. */
export async function specHtml(typemark: Typemark): Promise<string> {
  const module = (await import(new URL("check/html.mjs", specDir).href)) as { renderHtml: (typemark: Typemark) => string };
  return module.renderHtml(typemark);
}
