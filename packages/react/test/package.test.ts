// What would be published: exactly the compiled JavaScript, the
// declarations, the README, the licence and the manifest. The JavaScript
// imports React and nothing else, so the `typemark` package, which loads
// WebAssembly when imported, is only ever a source of types.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("../../", import.meta.url));
const repoDir = fileURLToPath(new URL("../../../../", import.meta.url));

/** Runs npm (the npm that runs the tests, or the one on PATH) and returns its standard output. */
function npm(args: string[]): string {
  const cli = process.env["npm_execpath"];
  const result = cli
    ? spawnSync(process.execPath, [cli, ...args], { cwd: packageDir, encoding: "utf8" })
    : spawnSync("npm", args, { cwd: packageDir, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const modules = readdirSync(`${packageDir}src`)
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => file.replace(/\.tsx?$/, ""));

test("npm pack would publish exactly the built package", () => {
  const [report] = JSON.parse(npm(["pack", "--dry-run", "--json", "--ignore-scripts"])) as [{ files: { path: string }[] }];
  assert.ok(report);
  const expected = ["LICENSE", "README.md", "package.json", ...modules.flatMap((m) => [`dist/${m}.js`, `dist/${m}.d.ts`])].sort();
  assert.deepEqual(report.files.map((f) => f.path).sort(), expected);
});

test("the JavaScript imports only React and its own modules", () => {
  for (const module of modules) {
    const code = readFileSync(`${packageDir}dist/${module}.js`, "utf8");
    const specifiers = [...code.matchAll(/^(?:import|export)\b.*?\bfrom "([^"]+)";$|^import "([^"]+)";$/gm)].map((match) => match[1] ?? match[2]);
    assert.ok(!/\bimport\(|\brequire\(/.test(code), `${module}.js loads a module dynamically`);
    for (const specifier of specifiers) assert.ok(specifier === "react" || specifier === "react/jsx-runtime" || specifier?.startsWith("./"), `${module}.js imports ${specifier}`);
  }
});

test("the manifest has no runtime dependencies, and React and typemark as peers", () => {
  const manifest = JSON.parse(readFileSync(`${packageDir}package.json`, "utf8")) as Record<string, unknown>;
  assert.equal(manifest.dependencies, undefined);
  assert.deepEqual(Object.keys(manifest.peerDependencies as object).sort(), ["react", "typemark"]);
});

test("nothing depends on a global window or document", () => {
  for (const module of modules) assert.ok(!/typeof (window|document)\b|globalThis\.(window|document)/.test(readFileSync(`${packageDir}dist/${module}.js`, "utf8")), module);
});

test("the licence is the repository's", () => {
  assert.deepEqual(readFileSync(`${packageDir}LICENSE`), readFileSync(`${repoDir}LICENSE`));
});
