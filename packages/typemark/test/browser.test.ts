// The browser entry point (dist/browser.js, the `browser` and `default`
// export conditions). It must not depend on Node.js: its module graph
// imports no `node:` module and uses no Node.js global. Loaded here with a
// `fetch` that serves the package's files, it gives the same results as the
// Node.js entry point for every fixture, and the expected outputs for the
// fixtures that run without a file system.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as node from "typemark";

import { fixtures, packageDir } from "./support.js";

const browserEntry = path.join(packageDir, "dist", "browser.js");

/** The relative imports of a compiled module, and whether it imports anything else. */
function imports(file: string): { relative: string[]; other: string[] } {
  const text = readFileSync(file, "utf8");
  const specifiers = [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*"([^"]+)"|\bimport\s*\(\s*"([^"]+)"\s*\)/g)].map(
    (m) => (m[1] ?? m[2]) as string,
  );
  return {
    relative: specifiers.filter((s) => s.startsWith("./")).map((s) => path.join(path.dirname(file), s)),
    other: specifiers.filter((s) => !s.startsWith("./")),
  };
}

test("the browser entry imports no Node.js module and uses no Node.js global", () => {
  const seen = new Set<string>();
  const queue = [browserEntry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const { relative, other } = imports(file);
    assert.deepEqual(other, [], `${path.basename(file)} imports only package files`);
    const code = readFileSync(file, "utf8");
    for (const global of ["process", "Buffer", "require", "__dirname", "__filename"]) {
      assert.doesNotMatch(code, new RegExp(`\\b${global}\\b`), `${path.basename(file)} uses ${global}`);
    }
    queue.push(...relative);
  }
  assert.deepEqual(
    [...seen].map((f) => path.basename(f)).sort(),
    ["browser.js", "common.js", "run.js", "wasm.js"],
    "the browser module graph",
  );
});

test("the browser entry loads with fetch and matches the Node.js entry", async (t) => {
  const served: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.protocol, "file:");
    served.push(path.relative(packageDir, fileURLToPath(url)));
    return new Response(readFileSync(fileURLToPath(url)));
  };
  let browser: typeof node;
  try {
    browser = (await import(pathToFileURL(browserEntry).href)) as typeof node;
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(served, [path.join("dist", "typemark.wasm")], "it fetches the module next to it");

  const all = fixtures();
  let expectedMatches = 0;
  for (const fixture of all) {
    const input = readFileSync(fixture.input);
    const typemark = browser.parse(input);
    assert.deepEqual(typemark, node.parse(input), fixture.name);
    assert.equal(browser.html(input), node.html(input), fixture.name);
    assert.equal(browser.isValid(typemark), node.isValid(typemark), fixture.name);
    if (!fixture.fileSystem) {
      assert.equal(`${JSON.stringify(typemark, null, 2)}\n`, fixture.expectedJson.toString("utf8"), fixture.name);
      assert.equal(browser.html(input), fixture.expectedHtml?.toString("utf8") ?? null, fixture.name);
      expectedMatches++;
    }
  }
  assert.ok(expectedMatches > 0);
  t.diagnostic(`browser entry: ${all.length} of ${all.length} fixtures equal the Node.js entry; ${expectedMatches} without a file system equal their expected files`);

  assert.throws(() => browser.parseFile("notes.tmd"), /parseFile and htmlFile need Node\.js/);
  assert.throws(() => browser.htmlFile(new URL("file:///notes.tmd")), /parseFile and htmlFile need Node\.js/);
});
