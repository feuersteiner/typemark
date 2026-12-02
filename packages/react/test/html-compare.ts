// The comparison of rendered HTML with a fixture's expected HTML. This file
// is the same in packages/react/test and packages/svelte/test, and a test
// there checks it.
//
// Both sides are parsed with jsdom's HTML parser (parse5, which implements
// the HTML standard's parsing algorithm) into a tree of elements, text and
// comments. A framework may write that tree differently from the spec, so
// the comparison applies these rules, and nothing else:
//
// - escaping: characters may be escaped differently (`'` or `&#x27;`, `>` or
//   `&gt;`); the parser decodes them, so text and attribute values are
//   compared as characters;
// - void-syntax: void elements may end with `/>` instead of ` />`; the parser
//   reads the same element;
// - attribute-order: attributes may come in another order, which has no
//   meaning in HTML; React writes `checked` last on `<input>`;
// - comments: comments are dropped; the expected HTML has none, and document
//   text never becomes one, because both renderers escape `<` in text; React's
//   `renderToString` and Svelte write comments of their own;
// - text-split: adjacent text nodes are joined, which serialized HTML cannot
//   show apart once comments are dropped;
// - empty-text: text nodes whose text is the empty string are dropped. The
//   HTML parser never makes one, so this only applies to a live DOM, where
//   Svelte's client runtime keeps them as anchors;
// - image-preloads (React only): React 19's server renderer writes a
//   `<link rel="preload" as="image">` for the images it renders, first in
//   the output when there is no `<head>`; such links are removed, but only
//   when each is exactly that, at the very start, for the `src` of an image
//   that the rest of the output contains.
//
// Every other node is compared exactly: element names, nesting and order,
// attribute names and values, and every character of every text node,
// whitespace included, so whitespace-only text nodes (the newlines between
// block elements) and the text of code blocks must match character for
// character. The comparison also checks that it models each serializer
// exactly: writing the framework's own parsed tree back in the framework's
// style gives the framework's bytes, and writing the expected tree in the
// spec's style gives the expected bytes. So a fixture that needs no rule is
// byte for byte identical, and every difference in bytes is accounted for by
// a named rule.

import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

export type CanonicalElement = { tag: string; attributes: [string, string][]; children: Canonical[] };
export type Canonical = string | { comment: string } | CanonicalElement;
export type Rule = "escaping" | "void-syntax" | "attribute-order" | "comments" | "text-split" | "empty-text" | "image-preloads";

/** How a serializer writes text, attribute values and void elements. */
export interface Style {
  readonly name: string;
  readonly text: (value: string) => string;
  readonly attribute: (value: string) => string;
  readonly voidEnd: "/>" | " />";
}

export interface Framework {
  readonly style: Style;
  /** Whether the framework's server output may start with image preload links. */
  readonly imagePreloads: boolean;
}

const replace = (pattern: RegExp, table: Record<string, string>) => (value: string) => value.replace(pattern, (c) => table[c] ?? c);
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };

/** Spec 17.1: `&`, `<`, `>` and `"` are escaped, in text and in attribute values; void elements end with ` />`. */
export const specStyle: Style = { name: "the spec", text: replace(/[&<>"]/g, ENTITIES), attribute: replace(/[&<>"]/g, ENTITIES), voidEnd: " />" };

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The tree of DOM nodes as they are, with nothing normalized. */
export function rawChildren(nodes: NodeListOf<ChildNode>): Canonical[] {
  const out: Canonical[] = [];
  for (const node of Array.from(nodes)) {
    if (node.nodeType === 3) out.push(node.nodeValue ?? "");
    else if (node.nodeType === 8) out.push({ comment: node.nodeValue ?? "" });
    else if (node.nodeType === 1) {
      const element = node as Element;
      const children = element.localName === "template" ? (element as HTMLTemplateElement).content.childNodes : element.childNodes;
      out.push({ tag: element.localName, attributes: Array.from(element.attributes, (a): [string, string] => [a.name, a.value]), children: rawChildren(children) });
    } else throw new Error(`unexpected node type ${node.nodeType} in rendered HTML`);
  }
  return out;
}

/** Parses an HTML fragment into its tree, with nothing normalized. */
export function parse(html: string): Canonical[] {
  return rawChildren(JSDOM.fragment(html).childNodes);
}

const isElement = (node: Canonical): node is CanonicalElement => typeof node !== "string" && "tag" in node;
const isComment = (node: Canonical): node is { comment: string } => typeof node !== "string" && "comment" in node;
const map = (tree: Canonical[], f: (children: Canonical[]) => Canonical[]): Canonical[] =>
  f(tree).map((node) => (isElement(node) ? { ...node, children: map(node.children, f) } : node));
const some = (tree: Canonical[], f: (children: Canonical[]) => boolean): boolean => f(tree) || tree.some((node) => isElement(node) && some(node.children, f));

const dropComments = (tree: Canonical[]) => map(tree, (children) => children.filter((node) => !isComment(node)));
const dropEmptyText = (tree: Canonical[]) => map(tree, (children) => children.filter((node) => node !== ""));
const joinText = (tree: Canonical[]) =>
  map(tree, (children) =>
    children.reduce<Canonical[]>((out, node) => {
      const last = out[out.length - 1];
      if (typeof node === "string" && typeof last === "string") out[out.length - 1] = last + node;
      else out.push(node);
      return out;
    }, []),
  );
const sortAttributes = (tree: Canonical[]): Canonical[] =>
  tree.map((node) =>
    isElement(node) ? { tag: node.tag, attributes: [...node.attributes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), children: sortAttributes(node.children) } : node,
  );

/** The canonical form of a tree: every rule but image-preloads applied. */
export function normalize(tree: Canonical[]): Canonical[] {
  return sortAttributes(joinText(dropEmptyText(dropComments(tree))));
}

/** The canonical form of an HTML fragment. */
export function canonical(html: string): Canonical[] {
  return normalize(parse(html));
}

/** The canonical form of DOM nodes. */
export function canonicalChildren(nodes: NodeListOf<ChildNode>): Canonical[] {
  return normalize(rawChildren(nodes));
}

/** Writes a tree as HTML in a serializer's style. */
export function serialize(tree: Canonical[], style: Style): string {
  return tree
    .map((node) => {
      if (typeof node === "string") return style.text(node);
      if (isComment(node)) return `<!--${node.comment}-->`;
      const attributes = node.attributes.map(([name, value]) => ` ${name}="${style.attribute(value)}"`).join("");
      if (VOID.has(node.tag)) return `<${node.tag}${attributes}${style.voidEnd}`;
      return `<${node.tag}${attributes}>${serialize(node.children, style)}</${node.tag}>`;
    })
    .join("");
}

/**
 * Removes React's image preloads from the start of a tree (see the comment
 * at the top), or returns the tree unchanged when they are not exactly that.
 */
export function withoutImagePreloads(tree: Canonical[]): Canonical[] {
  let start = 0;
  while (start < tree.length && isImagePreload(tree[start])) start += 1;
  const rest = tree.slice(start);
  const sources = new Set<string>();
  const collect = (nodes: Canonical[]): void => {
    for (const node of nodes) {
      if (!isElement(node)) continue;
      if (node.tag === "img") for (const [name, value] of node.attributes) if (name === "src") sources.add(value);
      collect(node.children);
    }
  };
  collect(rest);
  for (const link of tree.slice(0, start)) {
    const href = isElement(link) ? link.attributes.find(([name]) => name === "href")?.[1] : undefined;
    if (href === undefined || !sources.has(href)) return tree;
  }
  return rest;
}

function isImagePreload(node: Canonical | undefined): boolean {
  if (node === undefined || !isElement(node) || node.tag !== "link" || node.children.length > 0) return false;
  const names = node.attributes.map(([name, value]) => (name === "href" ? name : `${name}=${value}`)).sort();
  return names.join(" ") === "as=image href rel=preload";
}

/**
 * Asserts that a framework's HTML is the expected HTML, and returns the rules
 * the comparison needed: none exactly when the two are identical byte for
 * byte. With `model: false`, the HTML need not be the framework's own
 * output, which the tests of the comparison itself use: then only the trees
 * are compared.
 */
export function compareHtml(actual: string, expected: string, framework: Framework, message = "", { model = true } = {}): Set<Rule> {
  const expectedTree = parse(expected);
  const raw = parse(actual);
  if (model) {
    assert.equal(serialize(expectedTree, specStyle), expected, `${message}: the expected HTML is written in the spec's style`);
    assert.equal(serialize(raw, framework.style), actual, `${message}: the model of ${framework.style.name}'s serializer`);
  }
  const rules = new Set<Rule>();
  let tree = raw;
  if (framework.imagePreloads) {
    const stripped = withoutImagePreloads(tree);
    if (stripped.length !== tree.length) rules.add("image-preloads");
    tree = stripped;
  }
  if (some(tree, (children) => children.some(isComment))) rules.add("comments");
  tree = dropComments(tree);
  if (some(tree, (children) => children.some((node, i) => typeof node === "string" && typeof children[i + 1] === "string"))) rules.add("text-split");
  tree = joinText(tree);
  if (serialize(tree, { ...specStyle, voidEnd: framework.style.voidEnd }) !== serialize(tree, framework.style)) rules.add("escaping");
  if (framework.style.voidEnd !== specStyle.voidEnd && some(tree, (children) => children.some((node) => isElement(node) && VOID.has(node.tag)))) rules.add("void-syntax");
  if (!isDeepEqual(tree, expectedTree)) {
    assert.deepEqual(sortAttributes(tree), sortAttributes(expectedTree), message);
    rules.add("attribute-order");
  }
  if (model) assert.equal(rules.size === 0, actual === expected, `${message}: a rule was needed exactly when the bytes differ`);
  return rules;
}

/** Asserts that DOM nodes are the expected HTML, and returns the rules the comparison needed. */
export function compareNodes(nodes: NodeListOf<ChildNode>, expected: string, message = "", { imagePreloads = false } = {}): Set<Rule> {
  const expectedTree = parse(expected);
  const rules = new Set<Rule>();
  let tree = rawChildren(nodes);
  if (imagePreloads) {
    const stripped = withoutImagePreloads(tree);
    if (stripped.length !== tree.length) rules.add("image-preloads");
    tree = stripped;
  }
  if (some(tree, (children) => children.some(isComment))) rules.add("comments");
  tree = dropComments(tree);
  if (some(tree, (children) => children.includes(""))) rules.add("empty-text");
  tree = dropEmptyText(tree);
  if (some(tree, (children) => children.some((node, i) => typeof node === "string" && typeof children[i + 1] === "string"))) rules.add("text-split");
  tree = joinText(tree);
  if (!isDeepEqual(tree, expectedTree)) {
    assert.deepEqual(sortAttributes(tree), sortAttributes(expectedTree), message);
    rules.add("attribute-order");
  }
  return rules;
}

function isDeepEqual(a: unknown, b: unknown): boolean {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

/** Counts, for each rule, how many comparisons needed it. */
export function tally(results: Iterable<Set<Rule>>): string {
  const counts = new Map<Rule, number>();
  let total = 0;
  for (const rules of results) {
    total += 1;
    for (const rule of rules) counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  const listed = [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([rule, count]) => `${rule} ${count}`);
  return `${total} compared; needed per rule: ${listed.join(", ") || "none"}`;
}

/** Every element of a tree. */
export function* elements(tree: Canonical[]): Generator<CanonicalElement> {
  for (const node of tree) {
    if (!isElement(node)) continue;
    yield node;
    yield* elements(node.children);
  }
}
