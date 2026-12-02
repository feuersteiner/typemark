// The documents of the cold tests: every fixture, and the deepest documents
// the core produces, generated as Typemark source and parsed by the core
// itself, so that each is valid and its expected HTML is the core's.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { html as coreHtml, parse } from "typemark";
import type { Typemark as Tree } from "typemark";
import { deepest, nesting } from "../deepest.ts";
import { fixtures, specDir, specHtml } from "../support.ts";

export interface ColdDocument {
  readonly name: string;
  /** "fixture", "limit fixture" (nesting at the core's limits), or "generated". */
  readonly group: string;
  readonly typemark: Tree;
  readonly expected: string;
}

const fixtureDir = new URL("../tests/conformance/fixtures/", specDir);

/** The 63 nested emphasis spans of md-13-valid-emphasis-height-64 around `inner`: inline height 64 when `inner` has height 1. */
function emphasisLine(inner: string): string {
  const source = readFileSync(new URL("md-13-valid-emphasis-height-64.tmd", fixtureDir), "utf8");
  const line = source.split("\n").find((l) => l.startsWith("*a "));
  assert.ok(line, "the emphasis line of md-13-valid-emphasis-height-64");
  return line.replace(" x ", ` ${inner} `);
}

function generated(name: string, source: string, blocks: number, inline: number): ColdDocument {
  const typemark = parse(source);
  assert.deepEqual(typemark.diagnostics.filter((d) => d.severity === "error"), [], name);
  assert.deepEqual(nesting(typemark), { blocks, inline }, name);
  const expected = coreHtml(source);
  assert.ok(expected !== null, name);
  return { name, group: "generated", typemark, expected };
}

/** Every document the cold tests render. */
export async function coldDocuments(): Promise<ColdDocument[]> {
  const documents: ColdDocument[] = [];
  for (const fixture of fixtures) {
    if (!fixture.valid) continue;
    const { blocks, inline } = nesting(fixture.typemark);
    documents.push({ name: fixture.name, group: blocks === 64 || inline === 64 ? "limit fixture" : "fixture", typemark: fixture.typemark, expected: fixture.html ?? "" });
  }
  const headings = ["#", "##", "###", "####", "#####", "######"].map((marks, i) => `${marks} Level ${i + 1}\n`).join("\n");
  // The review's document: sections 1 to 6, then 64 block quotes around the
  // 63 nested spans of md-13-valid-emphasis-height-64.
  documents.push(generated("sections, 64 quotes, 63 spans", `${headings}\n${">".repeat(64)} ${emphasisLine("x")}\n`, 64, 64));
  // The deepest the core produces: sections 1 to 6, each arranged by a
  // layout (a <div> between sections); at depth 6, 64 block quotes and lists
  // to depth 64, each around 63 spans around an image without alternative text (inline
  // height 64);
  // and at depth 5 a table whose cell holds the same inline content.
  const spans = emphasisLine("![](https://example.com/i.png)");
  const worst = [
    "# One\n@layout: row\n",
    "## Two\n@layout: row\n",
    "### Three\n@layout: row\n",
    "#### Four\n@layout: row\n",
    "##### Table\n@table: title(text) desc(markdown)\n",
    `###### Row\n\n${spans}\n`,
    "##### Five\n@layout: row\n",
    `###### Six\n\n${">".repeat(64)} ${spans}\n\n${"- ".repeat(32)}${spans}\n`,
  ].join("\n");
  documents.push(generated("the deepest the core produces", worst, 64, 64));
  const combined = deepest();
  documents.push({ name: "every limit at once (built tree)", group: "generated", typemark: combined, expected: await specHtml(combined) });
  return documents;
}
