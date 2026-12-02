// Test support: the conformance fixtures, and the comparison of rendered
// HTML with a fixture's expected HTML.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { JSDOM } from "jsdom";
import type { Typemark } from "typemark";

// React reports mistakes (a missing key, an invalid prop) with
// console.error and console.warn: every test must leave both silent, except
// for the one warning that client rendering is known to give (see
// TABLE_WHITESPACE).
const reported: string[] = [];
let tableWhitespaceTolerated = false;
console.error = (...args: unknown[]) => void reported.push(format(...args));
console.warn = (...args: unknown[]) => void reported.push(format(...args));
afterEach(() => {
  const messages = reported.splice(0).filter((message) => !(tableWhitespaceTolerated && TABLE_WHITESPACE.test(message)));
  assert.deepEqual(messages, [], "React reported an error or warning");
});

/**
 * In development, React's client renderer warns that a whitespace text node
 * inside `<table>`, `<thead>`, `<tbody>` or `<tr>` "will cause a hydration
 * error". The HTML mapping puts a newline in each of them, and the HTML
 * parser keeps those newlines as text nodes, so the DOM has them and
 * hydration matches: the client tests show both. Only those tests tolerate
 * this one warning, and only for those four elements.
 */
const TABLE_WHITESPACE = /^In HTML, whitespace text nodes cannot be a child of <(table|thead|tbody|tr)>\./;

/** Lets the tests of this file give React's warning about newlines in table elements. */
export function tolerateTableWhitespaceWarning(): void {
  tableWhitespaceTolerated = true;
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

/**
 * A parsed HTML tree in canonical form. An element is its tag name, its
 * attributes sorted by name, and its children; a text node is its text.
 * Comments are dropped and adjacent text nodes are joined.
 */
export type Canonical = string | { tag: string; attributes: [string, string][]; children: Canonical[] };

const dom = new JSDOM("");

/**
 * Parses an HTML fragment with jsdom's HTML parser (parse5, which implements
 * the HTML standard's parsing algorithm) and returns its canonical tree.
 *
 * The canonical form forgets only what an HTML serializer may choose freely
 * and what React adds outside the document's own markup:
 *
 * - how characters are escaped (`'` or `&#x27;`, `>` or `&gt;`), because the
 *   parser decodes text and attribute values;
 * - how void elements are written (`<br />` or `<br/>`), because the parser
 *   sees the same element;
 * - the order of attributes, which has no meaning in HTML and which React
 *   chooses for `<input>`: it writes `checked` after every other attribute;
 * - comments, because the expected HTML has none and the renderers never put
 *   document text in one (text is always escaped); React's `renderToString`
 *   separates adjacent text with `<!-- -->`;
 * - the boundaries between adjacent text nodes, which serialized HTML cannot
 *   show: the joined text must still be equal character for character.
 *
 * Elements, their names, nesting and order, every attribute name and value,
 * and every text character, whitespace included, must still be equal.
 */
export function canonical(html: string): Canonical[] {
  return canonicalChildren(JSDOM.fragment(html).childNodes);
}

/** The canonical tree of DOM nodes, as {@link canonical} makes it. */
export function canonicalChildren(nodes: NodeListOf<ChildNode>): Canonical[] {
  const out: Canonical[] = [];
  for (const node of Array.from(nodes)) {
    if (node.nodeType === dom.window.Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      const last = out[out.length - 1];
      if (typeof last === "string") out[out.length - 1] = last + text;
      else out.push(text);
    } else if (node.nodeType === dom.window.Node.ELEMENT_NODE) {
      out.push(canonicalElement(node as Element));
    } else if (node.nodeType !== dom.window.Node.COMMENT_NODE) {
      throw new Error(`unexpected node type ${node.nodeType} in rendered HTML`);
    }
  }
  return out;
}

function canonicalElement(element: Element): Canonical {
  const attributes = Array.from(element.attributes, (a): [string, string] => [a.name, a.value]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const children = element.localName === "template" ? (element as HTMLTemplateElement).content.childNodes : element.childNodes;
  return { tag: element.localName, attributes, children: canonicalChildren(children) };
}

/**
 * React 19's server renderer writes a `<link rel="preload" as="image">` for
 * images, before the content when there is no `<head>` to put it in. These
 * hints are React's, not part of the rendered document, so they are removed
 * here, but only when every one of them is exactly such a link at the very
 * start and names the `src` of an image that the rest of the output contains.
 */
export function withoutImagePreloads(tree: Canonical[]): Canonical[] {
  const sources = new Set<string>();
  const collect = (nodes: Canonical[]): void => {
    for (const node of nodes) {
      if (typeof node === "string") continue;
      if (node.tag === "img") for (const [name, value] of node.attributes) if (name === "src") sources.add(value);
      collect(node.children);
    }
  };
  let start = 0;
  while (start < tree.length && isImagePreload(tree[start])) start += 1;
  const rest = tree.slice(start);
  collect(rest);
  for (const link of tree.slice(0, start)) {
    const href = typeof link === "string" ? undefined : link.attributes.find(([name]) => name === "href")?.[1];
    if (href === undefined || !sources.has(href)) return tree;
  }
  return rest;
}

function isImagePreload(node: Canonical | undefined): boolean {
  if (node === undefined || typeof node === "string" || node.tag !== "link" || node.children.length > 0) return false;
  const names = node.attributes.map(([name, value]) => (name === "href" ? name : `${name}=${value}`));
  return names.join(" ") === "as=image href rel=preload";
}

/**
 * Asserts that rendered HTML is the expected HTML. Returns `"bytes"` when the
 * two are identical, and `"canonical"` when they differ only in what
 * {@link canonical} forgets (and React's image preloads); fails otherwise.
 */
export function assertSameHtml(actual: string, expected: string, message?: string): "bytes" | "canonical" {
  if (actual === expected) return "bytes";
  assert.deepEqual(withoutImagePreloads(canonical(actual)), canonical(expected), message);
  return "canonical";
}

/** Every element of a canonical tree. */
export function* elements(tree: Canonical[]): Generator<Exclude<Canonical, string>> {
  for (const node of tree) {
    if (typeof node === "string") continue;
    yield node;
    yield* elements(node.children);
  }
}
