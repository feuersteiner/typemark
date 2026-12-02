// In a headless DOM (jsdom), rendering on the client builds the same DOM as
// the expected HTML, and hydrating the server output matches it without a
// recoverable error. React's development warning about newlines in table
// elements comes only from documents with a table.

import { window } from "./dom-globals.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { Typemark } from "@typemark/react";
import { compareNodes, tally, type Rule } from "./html-compare.js";
import { TABLE_WHITESPACE, takeTableWarnings, validFixtures } from "./support.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const hasTable = (html: string | null) => html?.includes('<table class="typemark-table">') ?? false;

test("client rendering builds the expected DOM for every valid fixture", async (t) => {
  const results: Set<Rule>[] = [];
  let warned = 0;
  for (const fixture of validFixtures) {
    const container = window.document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Typemark, { typemark: fixture.typemark })));
    results.push(compareNodes(container.childNodes, fixture.html ?? "", fixture.name));
    await act(async () => root.unmount());
    const warnings = takeTableWarnings();
    if (!hasTable(fixture.html)) assert.deepEqual(warnings, [], fixture.name);
    if (warnings.length > 0) warned += 1;
  }
  assert.ok(warned > 0, "React gives its table warning for documents with a table");
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} match; ${tally(results)}; the table warning came from ${warned} fixtures, all with a table`);
});

test("hydrating the server output of every valid fixture keeps its nodes and the expected DOM", async (t) => {
  const results: Set<Rule>[] = [];
  for (const fixture of validFixtures) {
    const element = createElement(Typemark, { typemark: fixture.typemark });
    const container = window.document.createElement("div");
    container.innerHTML = renderToString(element);
    const article = container.querySelector("article");
    const errors: unknown[] = [];
    const root = await act(async () => hydrateRoot(container, element, { onRecoverableError: (error) => void errors.push(error) }));
    assert.deepEqual(errors, [], fixture.name);
    assert.ok(article !== null && container.querySelector("article") === article, `${fixture.name}: hydration replaced the server's nodes`);
    results.push(compareNodes(container.childNodes, fixture.html ?? "", fixture.name, { imagePreloads: true }));
    await act(async () => root.unmount());
    const warnings = takeTableWarnings();
    if (!hasTable(fixture.html)) assert.deepEqual(warnings, [], fixture.name);
  }
  t.diagnostic(`${validFixtures.length} of ${validFixtures.length} match; ${tally(results)}`);
});

test("React's table warning is a development warning only: production builds log nothing", () => {
  const fixture = validFixtures.find((f) => hasTable(f.html));
  assert.ok(fixture);
  const dir = fileURLToPath(new URL("../table-warning/", import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = `${dir}document.json`;
  writeFileSync(file, JSON.stringify(fixture.typemark));
  const script = fileURLToPath(new URL("child/table-warning.js", import.meta.url));
  const run = (env: string) => {
    const result = spawnSync(process.execPath, [script, file], { encoding: "utf8", env: { ...process.env, NODE_ENV: env } });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split("\n").pop() ?? "") as { messages: string[]; table: boolean };
  };
  const development = run("development");
  const production = run("production");
  assert.ok(development.table && production.table);
  assert.ok(development.messages.some((message) => TABLE_WHITESPACE.test(message)), "development builds give the warning");
  assert.deepEqual(production.messages, []);
});
