// What would be published: exactly the components (as .svelte files, the
// form Svelte libraries ship in), the compiled modules, the declarations,
// the README, the licence and the manifest. The code imports Svelte and
// nothing else, so the `typemark` package, which loads WebAssembly when
// imported, is only ever a source of types.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { packageDir, repoDir } from "./support.ts";

/** Runs npm (the npm that runs the tests, or the one on PATH) and returns its standard output. */
function npm(args: string[]): string {
  const cli = process.env["npm_execpath"];
  const result = cli
    ? spawnSync(process.execPath, [cli, ...args], { cwd: packageDir, encoding: "utf8" })
    : spawnSync("npm", args, { cwd: packageDir, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** The files under src/, relative to it. */
const sources = (readdirSync(path.join(packageDir, "src"), { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(path.join(packageDir, "src"), path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));

test("npm pack would publish exactly the built package", () => {
  const [report] = JSON.parse(npm(["pack", "--dry-run", "--json", "--ignore-scripts"])) as [{ files: { path: string }[] }];
  assert.ok(report);
  const built = sources.flatMap((file) =>
    file.endsWith(".svelte") ? [`dist/${file}`, `dist/${file}.d.ts`] : [`dist/${file.replace(/\.ts$/, ".js")}`, `dist/${file.replace(/\.ts$/, ".d.ts")}`],
  );
  assert.deepEqual(report.files.map((f) => f.path).sort(), ["LICENSE", "README.md", "package.json", ...built].sort());
});

test("the code imports only Svelte and its own modules, and typemark only for types", () => {
  for (const file of sources) {
    const shipped = file.endsWith(".svelte") ? file : file.replace(/\.ts$/, ".js");
    const code = readFileSync(path.join(packageDir, "dist", shipped), "utf8");
    for (const match of code.matchAll(/^\s*(import|export)\b(.*?)\bfrom "([^"]+)";$/gm)) {
      const [, , clause = "", specifier = ""] = match;
      if (specifier === "typemark") assert.match(clause, /^\s*type\b/, `${shipped} imports typemark for more than types`);
      else assert.ok(specifier === "svelte" || specifier === "#environment" || specifier.startsWith("./") || specifier.startsWith("../"), `${shipped} imports ${specifier}`);
    }
    assert.ok(!/\bimport\(|\brequire\(/.test(code), `${shipped} loads a module dynamically`);
  }
});

test("the manifest has no runtime dependencies, and Svelte and typemark as peers", () => {
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as Record<string, unknown>;
  assert.equal(manifest.dependencies, undefined);
  assert.deepEqual(Object.keys(manifest.peerDependencies as object).sort(), ["svelte", "typemark"]);
});

test("server and client are told apart by the browser condition, through #environment, and the built component keeps that import", () => {
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as { imports: Record<string, Record<string, unknown>> };
  const environment = manifest.imports["#environment"];
  assert.ok(environment);
  assert.equal(environment["browser"], "./dist/environment/browser.js");
  assert.deepEqual(environment["default"], { default: "./dist/environment/server.js" });
  const built = readFileSync(path.join(packageDir, "dist", "Typemark.svelte"), "utf8");
  assert.match(built, /from "#environment"/);
  for (const file of sources.filter((f) => !f.startsWith("environment/"))) {
    const shipped = readFileSync(path.join(packageDir, "dist", file.endsWith(".svelte") ? file : file.replace(/\.ts$/, ".js")), "utf8");
    assert.ok(!/typeof (window|document)\b/.test(shipped), `${file} looks for a global window or document`);
  }
});

test("the licence is the repository's", () => {
  assert.deepEqual(readFileSync(path.join(packageDir, "LICENSE")), readFileSync(path.join(repoDir, "LICENSE")));
});

test("the HTML comparison and the deepest trees are the React package's tests' own", () => {
  for (const file of ["html-compare.ts", "deepest.ts", "destinations.ts"]) {
    assert.equal(readFileSync(path.join(packageDir, "test", file), "utf8"), readFileSync(path.join(repoDir, "packages", "react", "test", file), "utf8"), file);
  }
});

test("the mapping helpers are the React package's, apart from their opening comment", () => {
  const body = (file: string) => readFileSync(file, "utf8").replace(/^(\/\/.*\n)+/, "");
  assert.equal(body(path.join(packageDir, "src", "mapping.ts")), body(path.join(repoDir, "packages", "react", "src", "mapping.ts")));
});
