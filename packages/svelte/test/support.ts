// Test support: the conformance fixtures, server rendering, and the
// comparison of rendered HTML with a fixture's expected HTML.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { JSDOM } from "jsdom";
import { render } from "svelte/server";
import type { Typemark as Tree } from "typemark";
import { Typemark, type Overrides } from "@typemark/svelte";

// Svelte reports mistakes (in development builds, which the tests use) with
// console.error and console.warn: every test must leave both silent.
const reported: string[] = [];
console.error = (...args: unknown[]) => void reported.push(format(...args));
console.warn = (...args: unknown[]) => void reported.push(format(...args));
afterEach(() => {
  const messages = reported.splice(0);
  assert.deepEqual(messages, [], "Svelte reported an error or warning");
});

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

/**
 * A parsed HTML tree in canonical form. An element is its tag name, its
 * attributes sorted by name, and its children; a text node is its text.
 * Comments and empty text nodes are dropped and adjacent text nodes are
 * joined.
 */
export type Canonical = string | { tag: string; attributes: [string, string][]; children: Canonical[] };

const dom = new JSDOM("");

/**
 * Parses an HTML fragment with jsdom's HTML parser (parse5, which implements
 * the HTML standard's parsing algorithm) and returns its canonical tree.
 *
 * The canonical form forgets only what an HTML serializer may choose freely
 * and what Svelte adds outside the document's own markup:
 *
 * - how characters are escaped (`>` or `&gt;`), because the parser decodes
 *   text and attribute values;
 * - how void elements are written (`<br />` or `<br/>`), because the parser
 *   sees the same element;
 * - the order of attributes, which has no meaning in HTML;
 * - comments, because the expected HTML has none and the renderer never puts
 *   document text in one (text is always escaped), while Svelte's server
 *   output marks blocks and components with comments such as `<!--[-->`,
 *   `<!--]-->` and `<!---->` for hydration;
 * - the boundaries between adjacent text nodes, which serialized HTML cannot
 *   show and which those comments split, and empty text nodes, which
 *   serialized HTML cannot contain and which Svelte's client runtime keeps
 *   as anchors: the joined text must still be equal character for
 *   character.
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
      if (text === "") continue;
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
 * Asserts that rendered HTML is the expected HTML. Returns `"bytes"` when the
 * two are identical, and `"canonical"` when they differ only in what
 * {@link canonical} forgets; fails otherwise.
 */
export function assertSameHtml(actual: string, expected: string, message?: string): "bytes" | "canonical" {
  if (actual === expected) return "bytes";
  assert.deepEqual(canonical(actual), canonical(expected), message);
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
