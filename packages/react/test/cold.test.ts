// Cold renders: every case is the first render in a fresh Node.js process
// (test/cold/case.ts), where each level of nesting takes the most stack.
// Every valid fixture, the deepest documents the core produces, and
// documents at the renderers' depth limits are rendered with and without
// overrides, on the server (renderToStaticMarkup, renderToString), on the
// client (createRoot) and by hydration. Each outcome must be the expected
// HTML, or, exactly where renderDepth exceeds SERVER_DEPTH_LIMIT on the
// server, a TypemarkDepthError before any output; never a wrong rendering
// or a crash.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Typemark as Tree } from "typemark";
import { defaultComponents, renderDepth, SERVER_DEPTH_LIMIT } from "@typemark/react";
import { coldDocuments } from "./cold/documents.js";
import { runCold, type ColdCase, type ColdResult, type Mode, type Path } from "./cold/run.js";
import { deepParagraph, documentOf, emphasis, lists, quotes } from "./deepest.js";

/** The components through which the deepest paths go. */
const NESTING = ["document", "section", "heading", "properties", "property", "layout", "table", "table-row", "table-cell", "field", "markdown-value", "paragraph", "block-quote", "list", "list-item", "italic", "bold", "underline", "link"];
const EVERY = Object.keys(defaultComponents);
const PATHS: Path[] = ["server-static", "server-string", "client"];

interface Variant {
  readonly name: string;
  readonly overrides: readonly string[];
  readonly mode: Mode;
}

const none: Variant = { name: "no overrides", overrides: [], mode: "direct" };
const variants = (modes: Mode[]): Variant[] =>
  modes.flatMap((mode) => [
    ...NESTING.map((name) => ({ name: `${name} (${mode})`, overrides: [name], mode })),
    { name: `every nesting component (${mode})`, overrides: NESTING, mode },
    { name: `every component (${mode})`, overrides: EVERY, mode },
  ]);

/** What a case must give: the server refuses exactly the documents deeper than its limit. */
function expected(spec: ColdCase, typemark: Tree): ColdResult["status"] {
  if (spec.path === "client") return "ok";
  return renderDepth(typemark.document, new Set(spec.overrides)) > SERVER_DEPTH_LIMIT ? "depth-error" : "ok";
}

function table(rows: [string, string, ColdCase, ColdResult][]): string {
  const cells = new Map<string, Map<string, Map<string, number>>>();
  for (const [row, , spec, result] of rows) {
    const byPath = cells.get(row) ?? new Map<string, Map<string, number>>();
    cells.set(row, byPath);
    const counts = byPath.get(spec.path) ?? new Map<string, number>();
    byPath.set(spec.path, counts);
    counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
  }
  const paths: Path[] = [...PATHS, "hydrate"];
  const lines = [`| documents / overrides | ${paths.join(" | ")} |`, `| --- |${paths.map(() => " --- |").join("")}`];
  for (const [row, byPath] of cells) {
    lines.push(`| ${row} | ${paths.map((path) => [...(byPath.get(path) ?? new Map<string, number>())].map(([status, count]) => `${count} ${status}`).join(", ") || "-").join(" | ")} |`);
  }
  return lines.join("\n");
}

async function check(name: string, documents: { name: string; group: string; typemark: Tree; expected: string }[], plan: [string, Variant][]): Promise<string> {
  const byName = Object.fromEntries(documents.map((d) => [d.name, { typemark: d.typemark, expected: d.expected }]));
  const groups = Object.fromEntries(documents.map((d) => [d.name, d.group]));
  const cases: ColdCase[] = [];
  const labels: string[] = [];
  for (const [document, variant] of plan) {
    for (const path of PATHS) {
      cases.push({ document, path, overrides: variant.overrides, mode: variant.mode });
      labels.push(`${groups[document]}: ${variant.name}`);
    }
  }
  const results = await runCold(name, byName, cases);
  const rows: [string, string, ColdCase, ColdResult][] = [];
  const failures: string[] = [];
  results.forEach(([spec, result]) => {
    const document = byName[spec.document];
    assert.ok(document);
    const label = labels[cases.findIndex((c) => c.document === spec.document && c.overrides === spec.overrides && c.mode === spec.mode)] ?? "";
    rows.push([label, spec.document, spec, result]);
    const want = expected(spec, document.typemark);
    if (result.status !== want) failures.push(`${spec.document} / ${spec.path} / ${spec.overrides.join(",") || "none"} (${spec.mode}): ${result.status}, expected ${want}: ${result.detail}`);
  });
  assert.deepEqual(failures, []);
  return table(rows);
}

test("cold: every valid fixture and the deepest documents the core produces, with and without overrides", async (t) => {
  const documents = await coldDocuments();
  const plan: [string, Variant][] = [];
  for (const document of documents) {
    plan.push([document.name, none], [document.name, { name: "every component (wrap)", overrides: EVERY, mode: "wrap" }]);
    if (document.group !== "fixture") for (const variant of variants(["wrap", "direct"])) if (variant.name !== "every component (wrap)") plan.push([document.name, variant]);
  }
  const grouped = plan.map(([document, variant]): [string, Variant] => [document, { ...variant, name: variant.overrides.length === 0 ? variant.name : variant.overrides.length > 1 ? variant.name : `one nesting component (${variant.mode})` }]);
  t.diagnostic(`\n${await check("documents", documents, grouped)}`);
  for (const document of documents) if (document.group !== "fixture") t.diagnostic(`${document.name}: depth ${renderDepth(document.typemark.document, new Set())} without overrides`);
});

/**
 * A document of block quotes or lists around a paragraph of nested spans
 * whose renderDepth with `overrides` is the greatest at most `limit`
 * ("at"), or the least above it ("past"). Not every depth can be reached
 * when every level counts several times; the depth reached is reported.
 */
function nearDepth(limit: number, overrides: readonly string[], shape: "quotes" | "lists", side: "at" | "past"): [Tree, number] {
  const overridden = new Set(overrides);
  const range = { start: "0", end: "0" };
  let best: [Tree, number] | null = null;
  for (const leaf of ["text", "image"] as const) {
    for (const tight of [false, true]) {
      for (let spans = 0; spans < 64; spans += 1) {
        for (let depth = 0; depth < 400; depth += 1) {
          const inner = emphasis(spans);
          const content = leaf === "text" || spans === 0 ? inner : replaceLeaf(inner, { type: "image", range, src: "https://example.com/i.png", alt: null, width: null, height: null });
          const paragraph = { ...deepParagraph(), children: [content] };
          const tree = documentOf([shape === "quotes" ? quotes(depth, paragraph) : lists(depth * 2, paragraph, tight)]);
          const measured = renderDepth(tree.document, overridden);
          const fits = side === "at" ? measured <= limit : measured > limit;
          const better = best === null || (side === "at" ? measured > best[1] : measured < best[1]);
          if (fits && better) best = [tree, measured];
          if (measured > limit) break;
        }
        if (shape === "quotes" && tight) break;
      }
    }
  }
  if (best === null) throw new Error(`no document ${side} ${limit}`);
  return best;
}

/** The innermost text of a chain of spans replaced by `leaf`. */
function replaceLeaf(node: Tree["document"]["children"][number] | object, leaf: object): never {
  const copy = { ...(node as { children?: unknown[] }) };
  const child = copy.children?.[0];
  if (child !== undefined && typeof child === "object" && child !== null && "children" in child) copy.children = [replaceLeaf(child, leaf)];
  else copy.children = [leaf];
  return copy as never;
}

test("cold: at the server's depth limit the document renders, one past it the server refuses it", async (t) => {
  const sets: [string, readonly string[], Mode][] = [
    ["no overrides", [], "direct"],
    ["spans (wrap)", ["italic", "bold", "underline"], "wrap"],
    ["block quotes (wrap)", ["block-quote"], "wrap"],
    ["lists (wrap)", ["list", "list-item"], "wrap"],
    ["every component (wrap)", EVERY, "wrap"],
    ["every component (direct)", EVERY, "direct"],
  ];
  const documents: { name: string; group: string; typemark: Tree; expected: string }[] = [];
  const plan: [string, Variant][] = [];
  const { renderHtml } = (await import(new URL("../../../../spec/check/html.mjs", import.meta.url).href)) as { renderHtml: (t: Tree) => string };
  for (const [label, overrides, mode] of sets) {
    for (const shape of ["quotes", "lists"] as const) {
      for (const side of ["at", "past"] as const) {
        const [typemark, depth] = nearDepth(SERVER_DEPTH_LIMIT, overrides, shape, side);
        const name = `${shape} at depth ${depth}, ${label}`;
        documents.push({ name, group: side === "at" ? "at the limit" : "past the limit", typemark, expected: renderHtml(typemark) });
        plan.push([name, { name: `${shape}, ${label}`, overrides, mode }]);
        if (side === "at") assert.ok(depth >= SERVER_DEPTH_LIMIT - 2, name);
        else assert.ok(depth <= SERVER_DEPTH_LIMIT + 3, name);
      }
    }
  }
  t.diagnostic(`\n${await check("limits", documents, plan)}`);
});
