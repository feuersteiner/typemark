// What would be published: exactly the compiled JavaScript, the
// declarations, the WebAssembly module, the README, the licence and the
// manifest; and that the packed package, installed into another project,
// imports and runs as `npx typemark`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { SPEC_VERSION } from "typemark";

import { fixtures, packageDir, repoDir } from "./support.js";

/** Runs npm (the npm that runs the tests, or the one on PATH) and returns its standard output. */
function npm(args: string[], cwd = packageDir): string {
  const cli = process.env["npm_execpath"];
  const result = cli
    ? spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" })
    : spawnSync("npm", args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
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

test("the packed package installs, imports and runs as npx typemark", () => {
  const tmp = path.join(packageDir, "build", "tmp", "installed");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(path.join(tmp, "consumer"), { recursive: true });
  const [packed] = JSON.parse(
    npm(["pack", "--json", "--ignore-scripts", "--pack-destination", tmp]),
  ) as [{ filename: string }];
  assert.ok(packed);
  const consumer = path.join(tmp, "consumer");
  writeFileSync(path.join(consumer, "package.json"), '{ "name": "consumer", "private": true, "type": "module" }\n');
  npm(["install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts", path.join(tmp, packed.filename)], consumer);

  const fixture = fixtures().find((f) => !f.fileSystem && f.expectedHtml !== null);
  assert.ok(fixture, "a valid fixture without a file system");
  const script = `
    import { readFileSync } from "node:fs";
    import { parse, html } from "typemark";
    const input = readFileSync(${JSON.stringify(fixture.input)});
    process.stdout.write(JSON.stringify(parse(input), null, 2) + "\\n" + html(input));
  `;
  const imported = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { cwd: consumer });
  assert.equal(imported.status, 0, imported.stderr.toString());
  assert.equal(
    imported.stdout.toString(),
    fixture.expectedJson.toString("utf8") + (fixture.expectedHtml?.toString("utf8") ?? ""),
  );

  const json = npm(["exec", "--offline", "--", "typemark", "json", "--no-file-system", fixture.input], consumer);
  assert.equal(json, fixture.expectedJson.toString("utf8"));
});

test("the licence is the repository's", () => {
  assert.deepEqual(readFileSync(path.join(packageDir, "LICENSE")), readFileSync(path.join(repoDir, "LICENSE")));
});

test("the package has the version of the WebAssembly crate it ships", () => {
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as { version: string };
  const cargo = readFileSync(path.join(repoDir, "crates", "typemark-wasm", "Cargo.toml"), "utf8");
  assert.equal(/^version = "([^"]+)"$/m.exec(cargo)?.[1], manifest.version);
});

test("the package states the specification version that spec/typemark.md states", () => {
  const spec = readFileSync(path.join(repoDir, "spec", "typemark.md"), "utf8");
  assert.equal(/^\*\*Version (\S+?)\.\*\*/m.exec(spec)?.[1], SPEC_VERSION);
});
