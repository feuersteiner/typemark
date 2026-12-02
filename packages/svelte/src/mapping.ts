// The parts of the HTML mapping (spec section 17) that do not depend on
// Svelte: which properties are structural, the code block's language, where
// the mapping writes newlines between blocks, and which destinations the core
// rejected. Every input is already a node of the core's tree; nothing here
// reads Typemark or Markdown source. This file is the same as
// packages/react/src/mapping.ts apart from this comment, and a test checks it.

import type { Block, DiagnosticCode, Document, Frontmatter, Node, Paragraph, Property, Section, Typemark } from "typemark";

/** Whether the document has a diagnostic of severity `error` (spec section 16). Only documents without one have HTML. */
export function hasErrors(typemark: Typemark): boolean {
  return typemark.diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

const STRUCTURAL_NAMES: ReadonlySet<string> = new Set(["items", "layout", "table", "list"]);

/**
 * Whether a property of a section is structural (spec 6.2): `items`,
 * `layout`, `table`, `list`, or the schema property that the section's
 * `@items` names. The others are data properties, which the HTML lists.
 */
export function isStructural(section: Section, property: Property): boolean {
  if (STRUCTURAL_NAMES.has(property.name)) return true;
  const items = section.properties.find((p) => p.name === "items");
  return items !== undefined && items.value.type === "type-name" && items.value.value === property.name;
}

/**
 * The value of a code block's `data-language` attribute (spec 17.2): the
 * text of `info` before its first space, tab, or LF, or `null` when `info`
 * is `null` or that text is empty.
 */
export function language(info: string | null): string | null {
  if (info === null) return null;
  let end = 0;
  while (end < info.length && info[end] !== " " && info[end] !== "\t" && info[end] !== "\n") end += 1;
  return end === 0 ? null : info.slice(0, end);
}

/** The newline the HTML mapping writes between blocks. */
export const NEWLINE = "\n";

/**
 * Collects the children of a container element with the newlines of spec
 * 17.2, where "newline" appends LF unless the output already ends with one.
 * A block element (a section, a loose paragraph, a list, ...) has a newline
 * before and after it; a paragraph in a tight list is only its inline
 * content; a definition writes nothing. Whether the output ends with LF is
 * tracked from the container's opening tag, so the newlines come out exactly
 * where the mapping puts them, and an overridden component never changes the
 * whitespace around it.
 */
export class Lines<T> {
  readonly parts: (T | typeof NEWLINE)[] = [];
  #atLineStart: boolean;

  /** @param atLineStart whether the output ends with LF where the children start. */
  constructor(atLineStart: boolean) {
    this.#atLineStart = atLineStart;
  }

  /** Appends a block element: newline, the element, newline. */
  block(part: T): void {
    if (!this.#atLineStart) this.parts.push(NEWLINE);
    this.parts.push(part, NEWLINE);
    this.#atLineStart = true;
  }

  /** Appends inline content, which ends with LF only when `endsWithNewline`. */
  inline(part: T, endsWithNewline: boolean): void {
    this.parts.push(part);
    this.#atLineStart = endsWithNewline;
  }

  /** Appends something that the mapping renders as nothing, so no newline either. */
  silent(part: T): void {
    this.parts.push(part);
  }

  /** Appends the blocks of a container, each as the mapping writes it. */
  blocks<N extends Section | Block | Frontmatter>(nodes: readonly N[], tight: boolean, render: (node: N, index: number) => T): void {
    nodes.forEach((node, index) => {
      const part = render(node, index);
      if (node.type === "definition") this.silent(part);
      else if (node.type === "paragraph" && tight) this.inline(part, endsWithNewline(node));
      else this.block(part);
    });
  }

  /** The newline before a closing tag. */
  end(): void {
    if (!this.#atLineStart) this.parts.push(NEWLINE);
    this.#atLineStart = true;
  }
}

/** Whether the inline content of a paragraph, as the mapping writes it, ends with LF. */
function endsWithNewline(paragraph: Paragraph): boolean {
  const last = paragraph.children[paragraph.children.length - 1];
  if (last === undefined) return false;
  return last.type === "soft-break" || last.type === "hard-break" || (last.type === "text" && last.value.endsWith("\n"));
}

/** The index of the item's first paragraph, which holds a task item's input (spec 17.2), or -1. */
export function taskParagraph(children: readonly Block[]): number {
  return children.findIndex((child) => child.type === "paragraph");
}

const REFERENCE_CODES: ReadonlySet<DiagnosticCode> = new Set<DiagnosticCode>([
  "unsupported-scheme",
  "invalid-url",
  "invalid-relative-path",
  "reference-outside-root",
  "reference-not-found",
]);

/**
 * The destinations the core rejected (REF-1 to REF-4): those of the links,
 * images, and definitions that carry a reference error. A reference link
 * copies its definition's destination, and the error is on the definition, so
 * a link or image is rejected when its destination is one of these. A valid
 * document has none. The default components omit a rejected `href` or `src`,
 * so a document with errors that is rendered anyway never links to a
 * destination such as `javascript:`.
 */
export function rejectedDestinations(typemark: Typemark): ReadonlySet<string> {
  const ranges = new Set<string>();
  for (const diagnostic of typemark.diagnostics) {
    if (diagnostic.severity === "error" && REFERENCE_CODES.has(diagnostic.code)) {
      ranges.add(`${diagnostic.range.start}:${diagnostic.range.end}`);
    }
  }
  const rejected = new Set<string>();
  if (ranges.size === 0) return rejected;
  const pending: unknown[] = [typemark.document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null) continue;
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    const node = value as { type?: unknown; range?: { start: string; end: string }; destination?: unknown; src?: unknown };
    if (node.range !== undefined && ranges.has(`${node.range.start}:${node.range.end}`)) {
      if ((node.type === "link" || node.type === "definition") && typeof node.destination === "string") rejected.add(node.destination);
      if (node.type === "image" && typeof node.src === "string") rejected.add(node.src);
    }
    pending.push(...Object.values(value));
  }
  return rejected;
}

/**
 * Whether a link's `href` or an image's `src` may be written for a
 * destination. Whether a destination is valid is the core's verdict, which
 * reaches the renderers through the diagnostics; this is an allow-list for
 * trees the core did not produce, so that no destination can run script,
 * however leniently a browser parses URLs. A destination is kept only when:
 *
 * - it is not empty, and every character is printable ASCII (U+0021 to
 *   U+007E) other than `"`, `<`, `>` and `\`: so no space, control
 *   character, DEL or non-ASCII character anywhere, which browsers would
 *   strip or remove from a scheme (the destinations of spec/grammar.abnf
 *   use none of them);
 * - and it starts with a scheme that REF-1 allows, compared without case:
 *   `https` for links and images, `mailto` for links only; or it has no
 *   scheme and does not start with `/` (a relative path, as REF-2 requires;
 *   so no `//host`).
 *
 * A scheme is what `scheme-prefix` in spec/grammar.abnf matches: a letter,
 * then letters, digits, `+`, `-` or `.`, then `:`.
 */
export function allowedDestination(destination: string, kind: "link" | "image"): boolean {
  if (destination.length === 0) return false;
  for (const c of destination) {
    const code = c.codePointAt(0) ?? 0;
    if (code < 0x21 || code > 0x7e || c === '"' || c === "<" || c === ">" || c === "\\") return false;
  }
  const isLetter = (c: string) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
  let end = 0;
  if (isLetter(destination[0] ?? "")) {
    end = 1;
    while (end < destination.length) {
      const c = destination[end] ?? "";
      if (!(isLetter(c) || (c >= "0" && c <= "9") || c === "+" || c === "-" || c === ".")) break;
      end += 1;
    }
  }
  if (end === 0 || destination[end] !== ":") return !destination.startsWith("/");
  const scheme = destination.slice(0, end).toLowerCase();
  return scheme === "https" || (scheme === "mailto" && kind === "link");
}

/** Whether a link's `href` or an image's `src` is left out: the core rejected it, or allowedDestination does not keep it. */
export function isRejected(rejected: ReadonlySet<string>, destination: string, kind: "link" | "image"): boolean {
  return rejected.has(destination) || !allowedDestination(destination, kind);
}

/**
 * How many levels of nesting one override is assumed to add by default,
 * around what it renders: the override itself and up to three more levels
 * (in React an element, fragment, component, context provider, `memo`,
 * `forwardRef` or `<Suspense>`; in Svelte a component or a block such as
 * `{#if}`, `{#each}`, `{@render}` or `<svelte:boundary>`), for example a
 * wrapping element around the default component. Covers the common shapes
 * with one level to spare; a renderer can be told a larger number with the
 * `overrideLevels` prop.
 */
export const OVERRIDE_LEVELS = 4;

/** Throws a TypeError unless `levels` is a positive integer. */
export function checkOverrideLevels(levels: number): void {
  if (!Number.isInteger(levels) || levels < 1) throw new TypeError(`overrideLevels must be a positive integer, not ${String(levels)}`);
}

/**
 * The deepest nesting of a document as a renderer builds it: the greatest
 * number, on any path from the document to a leaf, of elements that the
 * default components write (an `<article>`, `<section>`, layout `<div>`,
 * `<table>` with its `<thead>` or `<tbody>`, `<tr>` and `<th>` or `<td>`,
 * `<blockquote>`, `<ul>` and `<li>`, `<p>`, a task's `<input>`, `<em>`, ...),
 * plus `overrideLevels` for every node on the path whose component is
 * overridden (`overridden` holds their component names). Without overrides
 * it is exactly the element nesting of the HTML (a test checks this for
 * every fixture). Frameworks' renderers use stack in proportion to it, so
 * the renderers compare it with what each framework handles (see
 * TypemarkDepthError). It walks the tree without recursion.
 */
export function renderDepth(document: Document, overridden: ReadonlySet<string>, overrideLevels: number = OVERRIDE_LEVELS): number {
  checkOverrideLevels(overrideLevels);
  const extra = (...names: string[]) => names.reduce((sum, name) => sum + (overridden.has(name) ? overrideLevels : 0), 0);
  let deepest = 0;
  // A node, the levels above it, whether it is a paragraph in a tight list,
  // and whether it is the first paragraph of a task item.
  const pending: [Node | null, number, boolean, boolean][] = [[document, 0, false, false]];
  while (pending.length > 0) {
    const [node, above, tight, task] = pending.pop() as [Node | null, number, boolean, boolean];
    const push = (child: Node | null, levels: number, childTight = false, childTask = false) => pending.push([child, above + levels, childTight, childTask]);
    let own = 0;
    switch (node?.type) {
      case undefined:
        // An element without content of its own, such as an empty cell.
        break;
      case "document":
        own = 1 + extra("document");
        for (const child of node.children) push(child, own);
        break;
      case "section": {
        own = 1 + extra("section");
        push(node.heading, own);
        const data = node.properties.filter((property) => !isStructural(node, property));
        for (const property of data) push(property.value, own + 2 + extra("properties", "property"));
        const table = node.properties.find((property) => property.name === "table")?.value;
        const layout = node.properties.find((property) => property.name === "layout")?.value;
        // A table: <table>, <thead> or <tbody>, <tr>, then <th> or <td>.
        if (table?.type === "schema") push(null, own + 4 + extra("table", "field-declaration"));
        for (const child of node.children) {
          if (child.type !== "section") push(child, own);
          else if (table?.type === "schema") {
            const cell = own + 4 + extra("table", "table-row", "table-cell");
            push(null, cell);
            for (const field of child.fields ?? []) push(field.value, cell + extra("field"));
          } else push(child, own + (layout?.type === "layout" ? 1 + extra("layout") : 0));
        }
        break;
      }
      case "heading":
      case "markdown-value":
        own = (node.type === "heading" ? 1 : 0) + extra(node.type);
        for (const child of node.children) push(child, own);
        break;
      case "paragraph":
        own = (tight ? 0 : 1) + extra("paragraph");
        if (task) push(null, own + 1 + extra("task"));
        for (const child of node.children) push(child, own);
        break;
      case "block-quote":
        own = 1 + extra("block-quote");
        for (const child of node.children) push(child, own);
        break;
      case "list":
        own = 2 + extra("list", "list-item");
        for (const item of node.children) {
          const first = item.checked === null ? -1 : taskParagraph(item.children);
          item.children.forEach((child, index) => push(child, own, node.tight, index === first));
          if (item.children.length === 0) push(null, own);
        }
        break;
      case "italic":
      case "bold":
      case "underline":
      case "link":
        own = 1 + extra(node.type);
        for (const child of node.children) push(child, own);
        break;
      case "code-block":
        own = 2 + extra("code-block");
        break;
      case "thematic-break":
      case "image":
      case "hard-break":
      case "code":
        own = 1 + extra(node.type);
        break;
      default:
        own = node === null ? 0 : extra(node.type);
    }
    deepest = Math.max(deepest, above + own);
  }
  return deepest;
}

/**
 * A document nests more deeply than a framework's renderer can build with
 * the stack it has (see renderDepth). It is thrown before anything is
 * rendered, so a renderer never stops part way or leaves content out.
 */
export class TypemarkDepthError extends Error {
  override readonly name = "TypemarkDepthError";
  /** The document's nesting as renderDepth measures it, overrides included. */
  readonly depth: number;
  /** The greatest nesting this renderer builds. */
  readonly limit: number;
  /** The renderer: for example "React server rendering" or "Svelte client rendering". */
  readonly renderer: string;

  constructor(depth: number, limit: number, renderer: string) {
    super(`The document nests ${depth} levels deep (overrides counted), more than ${renderer} can build: its limit is ${limit}.`);
    this.depth = depth;
    this.limit = limit;
    this.renderer = renderer;
  }
}
