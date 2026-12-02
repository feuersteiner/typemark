// Cold renders: every case is the first render in a fresh Node.js process
// (test/cold/case.ts), where each level of nesting takes the most stack.
// Every valid fixture, the deepest documents the core produces, and
// documents at the depth limit are rendered with and without overrides of
// many shapes, by every server renderer (renderToStaticMarkup,
// renderToString, renderToReadableStream, renderToPipeableStream), on the
// client (createRoot) and by hydration, with React's development build and,
// for the limit cases, its production build. Each outcome must be the
// expected HTML, or, exactly where renderDepth (with the declared
// overrideLevels) exceeds DEPTH_LIMIT, a TypemarkDepthError before any
// output; never a wrong rendering or a crash.

import assert from "node:assert/strict";
import { test } from "node:test";
import { html as coreHtml, parse } from "typemark";
import type { Typemark as Tree } from "typemark";
import { defaultComponents, DEPTH_LIMIT, OVERRIDE_LEVELS, renderDepth } from "@typemark/react";
import { coldDocuments } from "./cold/documents.js";
import { runCold, SHAPE_LEVELS, type ColdCase, type ColdResult, type Path, type Shape } from "./cold/run.js";
import { deepParagraph, documentOf, emphasis, lists, quotes } from "./deepest.js";
import { specHtml } from "./support.js";

/** The components through which the deepest paths go. */
const NESTING = ["document", "section", "heading", "properties", "property", "layout", "table", "table-row", "table-cell", "field", "markdown-value", "paragraph", "block-quote", "list", "list-item", "italic", "bold", "underline", "link"];
const EVERY = Object.keys(defaultComponents);
const ALL_PATHS: Path[] = ["server-static", "server-string", "server-stream", "server-pipe", "client"];

interface Variant {
  readonly name: string;
  readonly overrides: readonly string[];
  readonly shape: Shape;
  readonly levels?: number;
}

interface Doc {
  readonly name: string;
  readonly group: string;
  readonly typemark: Tree;
  readonly expected: string;
}

/** What a case must give: on every path, a refusal exactly when the depth exceeds the limit. */
function expected(spec: ColdCase, typemark: Tree): ColdResult["status"] {
  return renderDepth(typemark.document, new Set(spec.overrides), spec.levels ?? OVERRIDE_LEVELS) > DEPTH_LIMIT ? "depth-error" : "ok";
}

function table(rows: [string, ColdCase, ColdResult][], paths: Path[]): string {
  const cells = new Map<string, Map<string, Map<string, number>>>();
  for (const [row, spec, result] of rows) {
    const byPath = cells.get(row) ?? new Map<string, Map<string, number>>();
    cells.set(row, byPath);
    const counts = byPath.get(spec.path) ?? new Map<string, number>();
    byPath.set(spec.path, counts);
    counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
  }
  const all: Path[] = [...paths, "hydrate"];
  const lines = [`| documents / overrides | ${all.join(" | ")} |`, `| --- |${all.map(() => " --- |").join("")}`];
  for (const [row, byPath] of cells) lines.push(`| ${row} | ${all.map((path) => [...(byPath.get(path) ?? new Map<string, number>())].map(([status, count]) => `${count} ${status}`).join(", ") || "-").join(" | ")} |`);
  return lines.join("\n");
}

async function check(name: string, documents: Doc[], plan: [string, Variant][], paths: Path[], env: ColdCase["env"] = "development"): Promise<string> {
  const byName = Object.fromEntries(documents.map((d) => [d.name, { typemark: d.typemark, expected: d.expected }]));
  const groups = Object.fromEntries(documents.map((d) => [d.name, d.group]));
  const cases: ColdCase[] = [];
  const labels = new Map<ColdCase, string>();
  for (const [document, variant] of plan) {
    for (const path of paths) {
      const spec: ColdCase = variant.levels === undefined ? { document, path, overrides: variant.overrides, shape: variant.shape, env } : { document, path, overrides: variant.overrides, shape: variant.shape, levels: variant.levels, env };
      cases.push(spec);
      labels.set(spec, `${groups[document]}: ${variant.name}`);
    }
  }
  const results = await runCold(name, byName, cases);
  const rows: [string, ColdCase, ColdResult][] = [];
  const failures: string[] = [];
  for (const [spec, result] of results) {
    const document = byName[spec.document];
    assert.ok(document);
    const original = cases.find((c) => c.document === spec.document && c.overrides === spec.overrides && c.shape === spec.shape && c.levels === spec.levels);
    rows.push([labels.get(original as ColdCase) ?? "", spec, result]);
    const want = expected(spec, document.typemark);
    if (result.status !== want) failures.push(`${spec.document} / ${spec.path} / ${spec.overrides.length} overridden (${spec.shape}, levels ${spec.levels ?? "default"}): ${result.status}, expected ${want}: ${result.detail}`);
  }
  assert.deepEqual(failures, []);
  return table(rows, paths);
}

test("cold: every valid fixture and the deepest documents the core produces, with and without overrides", async (t) => {
  const documents = await coldDocuments();
  const plan: [string, Variant][] = [];
  const none: Variant = { name: "no overrides", overrides: [], shape: "direct" };
  for (const document of documents) {
    plan.push([document.name, none], [document.name, { name: "every component (wrap)", overrides: EVERY, shape: "wrap" }]);
    if (document.group === "fixture") continue;
    for (const shape of ["wrap", "direct"] as const) {
      for (const name of NESTING) plan.push([document.name, { name: `one nesting component (${shape})`, overrides: [name], shape }]);
      plan.push([document.name, { name: `every nesting component (${shape})`, overrides: NESTING, shape }]);
      if (shape === "direct") plan.push([document.name, { name: "every component (direct)", overrides: EVERY, shape }]);
    }
  }
  t.diagnostic(`\n${await check("documents", documents, plan, ["server-static", "server-string", "client"])}`);
  for (const document of documents) if (document.group !== "fixture") t.diagnostic(`${document.name}: depth ${renderDepth(document.typemark.document, new Set())} without overrides`);
});

/**
 * A document of block quotes or lists around a paragraph of nested spans
 * whose renderDepth with `overrides` and `levels` is the greatest at most
 * `limit` ("at"), or the least above it ("past"). Not every depth can be
 * reached when every level counts several times; the depth is reported.
 */
function nearDepth(limit: number, overrides: readonly string[], levels: number, shape: "quotes" | "lists", side: "at" | "past"): [Tree, number] {
  const overridden = new Set(overrides);
  const range = { start: "0", end: "0" };
  let best: [Tree, number] | null = null;
  for (const leaf of ["text", "image"] as const) {
    for (const tight of shape === "quotes" ? [false] : [false, true]) {
      for (let spans = 0; spans < 64; spans += 1) {
        const inner = emphasis(spans);
        const content = leaf === "text" || spans === 0 ? inner : replaceLeaf(inner, { type: "image", range, src: "https://example.com/i.png", alt: null, width: null, height: null });
        const make = (depth: number) => documentOf([shape === "quotes" ? quotes(depth, { ...deepParagraph(), children: [content] }) : lists(depth * 2, { ...deepParagraph(), children: [content] }, tight)]);
        const measure = (depth: number) => renderDepth(make(depth).document, overridden, levels);
        let low = -1;
        let high = limit + 1;
        while (high - low > 1) {
          const middle = Math.floor((low + high) / 2);
          if (measure(middle) <= limit) low = middle;
          else high = middle;
        }
        const depth = side === "at" ? low : low + 1;
        if (depth < 0) continue;
        const measured = measure(depth);
        const fits = side === "at" ? measured <= limit : measured > limit;
        if (fits && (best === null || (side === "at" ? measured > best[1] : measured < best[1]))) best = [make(depth), measured];
      }
    }
  }
  if (best === null) throw new Error(`no document ${side} ${limit}`);
  return best;
}

/** The innermost text of a chain of spans replaced by `leaf`. */
function replaceLeaf(node: object, leaf: object): never {
  const copy = { ...(node as { children?: unknown[] }) };
  const child = copy.children?.[0];
  if (child !== undefined && typeof child === "object" && child !== null && "children" in child) copy.children = [replaceLeaf(child, leaf)];
  else copy.children = [leaf];
  return copy as never;
}

/** Documents just within and just past the limit, for each shape and set of overrides; heavier shapes declare their levels. */
async function limitPlan(shapes: readonly Shape[], sets: readonly [string, readonly string[]][]): Promise<[Doc[], [string, Variant][]]> {
  const documents: Doc[] = [];
  const plan: [string, Variant][] = [];
  const variants: Variant[] = [{ name: "no overrides", overrides: [], shape: "direct" }];
  for (const shape of shapes) {
    for (const [label, overrides] of sets) {
      const levels = SHAPE_LEVELS[shape] > OVERRIDE_LEVELS ? SHAPE_LEVELS[shape] : undefined;
      variants.push(levels === undefined ? { name: `${label} (${shape})`, overrides, shape } : { name: `${label} (${shape}, overrideLevels ${levels})`, overrides, shape, levels });
      // The lightest shape, declared exactly: a smaller budget admits deeper documents.
      if (SHAPE_LEVELS[shape] === 1) variants.push({ name: `${label} (${shape}, overrideLevels 1)`, overrides, shape, levels: 1 });
    }
  }
  for (const variant of variants) {
    for (const docShape of ["quotes", "lists"] as const) {
      for (const side of ["at", "past"] as const) {
        const [typemark, depth] = nearDepth(DEPTH_LIMIT, variant.overrides, variant.levels ?? OVERRIDE_LEVELS, docShape, side);
        if (side === "at") assert.ok(depth >= DEPTH_LIMIT - 6, `${variant.name}: ${depth}`);
        else assert.ok(depth <= DEPTH_LIMIT + 6, `${variant.name}: ${depth}`);
        const name = `${docShape} at depth ${depth}, ${variant.name}`;
        documents.push({ name, group: side === "at" ? "at the limit" : "past the limit", typemark, expected: await specHtml(typemark) });
        plan.push([name, variant]);
      }
    }
  }
  return [documents, plan];
}

const SETS: [string, readonly string[]][] = [
  ["block quotes and list items", ["block-quote", "list-item"]],
  ["every nesting component", NESTING],
  ["every component", EVERY],
];
const SHAPES: Shape[] = ["direct", "wrap", "memo", "forwardRef", "hook", "marker", "fragment", "passthrough", "provider", "suspense", "fragments2", "markers2", "markers4"];

test("cold: at the depth limit every shape of override within its declared levels renders exactly, past it the document is refused", async (t) => {
  const [documents, plan] = await limitPlan(SHAPES, SETS);
  t.diagnostic(`\n${await check("limits", documents, plan, ALL_PATHS)}`);
});

test("cold, production build: at the depth limit the document renders exactly, past it it is refused", async (t) => {
  const [documents, plan] = await limitPlan(["wrap", "suspense", "fragments2"], SETS);
  t.diagnostic(`\n${await check("limits-production", documents, plan, ALL_PATHS, "production")}`);
});

test("cold: the review's document, 64 block quotes around 10 nested spans, renders exactly or is refused as its depth with overrides says", async (t) => {
  const spans = (n: number): string => (n === 0 ? "x" : `${n % 2 === 0 ? "*" : "_"}a ${spans(n - 1)} a${n % 2 === 0 ? "*" : "_"}`);
  const source = `# T\n\n${">".repeat(64)} ${spans(10)}\n`;
  const typemark = parse(source);
  assert.deepEqual(typemark.diagnostics, []);
  const html = coreHtml(source);
  assert.ok(html !== null);
  const documents: Doc[] = [{ name: "review", group: "the review's document", typemark, expected: html }];
  const plan: [string, Variant][] = [];
  for (const overrides of [["block-quote"], ["italic", "bold"], ["paragraph", "block-quote"]]) {
    for (const shape of ["fragment", "marker", "passthrough", "provider", "suspense", "fragments2"] as const) {
      plan.push(["review", { name: `${overrides.join(", ")} (${shape})`, overrides, shape }]);
    }
  }
  t.diagnostic(`depth without overrides ${renderDepth(typemark.document, new Set())}\n${await check("review", documents, plan, ALL_PATHS)}`);
});
