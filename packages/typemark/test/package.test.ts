// What would be published: exactly the compiled JavaScript, the
// declarations, the WebAssembly module, the README, the licence and the
// manifest.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { packageDir, repoDir } from "./support.js";

/** Runs npm: the npm that runs the tests, or the one on PATH. */
function npm(args: string[]): string {
  const cli = process.env["npm_execpath"];
  const result = cli
    ? spawnSync(process.execPath, [cli, ...args], { cwd: packageDir, encoding: "utf8" })
    : spawnSync("npm", args, { cwd: packageDir, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("npm pack would publish exactly the built package", () => {
  const [report] = JSON.parse(npm(["pack", "--dry-run", "--json", "--ignore-scripts"])) as [
    { files: { path: string }[] },
  ];
  assert.ok(report);
  const modules = readdirSync(path.join(packageDir, "src"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.slice(0, -".ts".length));
  const expected = [
    "LICENSE",
    "README.md",
    "package.json",
    "dist/typemark.wasm",
    ...modules.flatMap((m) => [`dist/${m}.js`, `dist/${m}.d.ts`]),
  ].sort();
  assert.deepEqual(report.files.map((f) => f.path).sort(), expected);
});

test("the licence is the repository's", () => {
  assert.deepEqual(readFileSync(path.join(packageDir, "LICENSE")), readFileSync(path.join(repoDir, "LICENSE")));
});

test("the package has the version of the WebAssembly crate it ships", () => {
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as { version: string };
  const cargo = readFileSync(path.join(repoDir, "crates", "typemark-wasm", "Cargo.toml"), "utf8");
  assert.equal(/^version = "([^"]+)"$/m.exec(cargo)?.[1], manifest.version);
});
