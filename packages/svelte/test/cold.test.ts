// Cold renders: every case is the first render in a fresh Node.js process
// (test/cold/case.ts), with the components compiled in development mode,
// where each level of nesting takes the most stack. Every valid fixture, the
// deepest documents the core produces, and documents at the renderers'
// depth limits are rendered with and without overrides, on the server
// (svelte/server), on the client (mount) and by hydration. Each outcome must
// be the expected HTML, or, exactly where renderDepth exceeds the limit of
// the renderer (SERVER_DEPTH_LIMIT; CLIENT_DEPTH_LIMIT when components are
// overridden), a TypemarkDepthError before any output; never a wrong
// rendering or a crash.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Typemark as Tree } from "typemark";
import { CLIENT_DEPTH_LIMIT, defaultComponents, DIRECT_DEPTH_LIMIT, renderDepth, SERVER_DEPTH_LIMIT } from "@typemark/svelte";
import { coldDocuments } from "./cold/documents.ts";
import { runCold, type ColdCase, type ColdResult, type Mode, type Path } from "./cold/run.ts";
import { deepParagraph, documentOf, emphasis, lists, quotes } from "./deepest.ts";
import { specHtml } from "./support.ts";

/** The components through which the deepest paths go. */
const NESTING = ["document", "section", "heading", "properties", "property", "layout", "table", "table-row", "table-cell", "field", "markdown-value", "paragraph", "block-quote", "list", "list-item", "italic", "bold", "underline", "link"];
const EVERY = Object.keys(defaultComponents);
const PATHS: Path[] = ["server", "client"];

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

/**
 * What a case must give: the server refuses exactly the documents deeper
 * than its limit; the client refuses exactly those deeper than its limit
 * with an override, and writes deeper ones without overrides into the DOM,
 * up to the direct limit.
 */
function expected(spec: ColdCase, typemark: Tree): ColdResult["status"] {
  const depth = renderDepth(typemark.document, new Set(spec.overrides));
  if (spec.path === "server") return depth > SERVER_DEPTH_LIMIT ? "depth-error" : "ok";
  if (spec.overrides.length > 0) return depth > CLIENT_DEPTH_LIMIT ? "depth-error" : "ok";
  return depth > DIRECT_DEPTH_LIMIT ? "depth-error" : "ok";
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
    for (const tight of shape === "quotes" ? [false] : [false, true]) {
      for (let spans = 0; spans < 64; spans += 1) {
        const inner = emphasis(spans);
        const content = leaf === "text" || spans === 0 ? inner : replaceLeaf(inner, { type: "image", range, src: "https://example.com/i.png", alt: null, width: null, height: null });
        const make = (depth: number) => documentOf([shape === "quotes" ? quotes(depth, { ...deepParagraph(), children: [content] }) : lists(depth * 2, { ...deepParagraph(), children: [content] }, tight)]);
        const measure = (depth: number) => renderDepth(make(depth).document, overridden);
        // The greatest depth whose document fits within the limit, by bisection.
        let low = -1;
        let high = limit + 1;
        while (high - low > 1) {
          const middle = Math.floor((low + high) / 2);
          if (measure(middle) <= limit) low = middle;
          else high = middle;
        }
        for (const depth of side === "at" ? [low] : [low + 1]) {
          if (depth < 0) continue;
          const measured = measure(depth);
          const fits = side === "at" ? measured <= limit : measured > limit;
          if (fits && (best === null || (side === "at" ? measured > best[1] : measured < best[1]))) best = [make(depth), measured];
        }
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

const LIMIT_SETS: [string, readonly string[], Mode][] = [
  ["no overrides", [], "direct"],
  ["spans (wrap)", ["italic", "bold", "underline"], "wrap"],
  ["block quotes (wrap)", ["block-quote"], "wrap"],
  ["lists (wrap)", ["list", "list-item"], "wrap"],
  ["every component (wrap)", EVERY, "wrap"],
  ["every component (direct)", EVERY, "direct"],
];

/** Documents just within and just past `limit`, for every set of overrides and both shapes. */
async function limitDocuments(limit: number): Promise<[{ name: string; group: string; typemark: Tree; expected: string }[], [string, Variant][]]> {
  const documents: { name: string; group: string; typemark: Tree; expected: string }[] = [];
  const plan: [string, Variant][] = [];
  for (const [label, overrides, mode] of LIMIT_SETS) {
    for (const shape of ["quotes", "lists"] as const) {
      for (const side of ["at", "past"] as const) {
        const [typemark, depth] = nearDepth(limit, overrides, shape, side);
        const name = `${shape} at depth ${depth}, ${label}`;
        if (side === "at") assert.ok(depth >= limit - 2, name);
        else assert.ok(depth <= limit + 3, name);
        documents.push({ name, group: side === "at" ? `at the limit of ${limit}` : `past the limit of ${limit}`, typemark, expected: await specHtml(typemark) });
        plan.push([name, { name: `${shape}, ${label}`, overrides, mode }]);
      }
    }
  }
  return [documents, plan];
}

test("cold: at the server's depth limit the document renders; past it, the server refuses it", async (t) => {
  const [documents, plan] = await limitDocuments(SERVER_DEPTH_LIMIT);
  t.diagnostic(`\n${await check("server-limits", documents, plan)}`);
});

test("cold: at the limit of writing into the DOM directly the document renders; past it, the client refuses it", async (t) => {
  const [documents, plan] = await limitDocuments(DIRECT_DEPTH_LIMIT);
  t.diagnostic(`\n${await check("direct-limits", documents, plan)}`);
});

test("cold: at the client's depth limit the document renders; past it, it renders only without overrides", async (t) => {
  const [documents, plan] = await limitDocuments(CLIENT_DEPTH_LIMIT);
  t.diagnostic(`\n${await check("client-limits", documents, plan)}`);
});
