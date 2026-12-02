// What would be published: exactly the compiled JavaScript, the
// declarations, the WebAssembly module, the README, the licence and the
// manifest; and that the packed package, installed into another project,
// imports and runs as `npx typemark`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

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

test("packing fails when dist/ is missing or stale", () => {
  const script = path.join(packageDir, "scripts", "check-dist.mjs");
  const check = (dir?: string) =>
    spawnSync(process.execPath, dir === undefined ? [script] : [script, dir], { cwd: packageDir, encoding: "utf8" });
  assert.equal(check().status, 0, `the built package is ready: ${check().stderr}`);

  // A package with a source file and no dist/: refused, by the script and
  // by npm pack through prepack.
  const fake = path.join(packageDir, "build", "tmp", "unbuilt", "package");
  rmSync(path.dirname(fake), { recursive: true, force: true });
  mkdirSync(path.join(fake, "src"), { recursive: true });
  writeFileSync(path.join(fake, "src", "a.ts"), "export {};\n");
  writeFileSync(
    path.join(fake, "package.json"),
    JSON.stringify({ name: "unbuilt", version: "0.0.0", scripts: { prepack: `node ${JSON.stringify(script)} .` } }),
  );
  const missing = check(fake);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /dist\/a\.js is missing/);
  assert.match(missing.stderr, /dist\/typemark\.wasm is missing/);
  const cli = process.env["npm_execpath"];
  const packed = cli
    ? spawnSync(process.execPath, [cli, "pack", "--dry-run"], { cwd: fake, encoding: "utf8" })
    : spawnSync("npm", ["pack", "--dry-run"], { cwd: fake, encoding: "utf8", shell: process.platform === "win32" });
  assert.notEqual(packed.status, 0, "npm pack runs the guard");

  // Built, then a source changed afterwards: stale.
  mkdirSync(path.join(fake, "dist"));
  for (const built of ["a.js", "a.d.ts", "typemark.wasm"]) writeFileSync(path.join(fake, "dist", built), "");
  assert.equal(check(fake).status, 0);
  const later = new Date(Date.now() + 60_000);
  utimesSync(path.join(fake, "src", "a.ts"), later, later);
  const stale = check(fake);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /dist\/a\.js is older than src\/a\.ts/);
});

test("every file the build reads makes dist/ stale when it is newer", async () => {
  const guard = (await import(
    pathToFileURL(path.join(packageDir, "scripts", "check-dist.mjs")).href
  )) as typeof import("../scripts/check-dist.mjs");
  // A repository with every kind of file the build reads.
  const repo = path.join(packageDir, "build", "tmp", "fake-repo");
  rmSync(repo, { recursive: true, force: true });
  const pkg = path.join(repo, "packages", "pkg");
  const inputs = [
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain",
    "rust-toolchain.toml",
    ".cargo/config",
    ".cargo/config.toml",
    "crates/typemark/Cargo.toml",
    "crates/typemark/build.rs",
    "crates/typemark/src/lib.rs",
    "crates/typemark/src/tables/entities.rs",
    "crates/typemark-wasm/Cargo.toml",
    "crates/typemark-wasm/build.rs",
    "crates/typemark-wasm/src/lib.rs",
    "packages/pkg/src/a.ts",
    "packages/pkg/tsconfig.json",
    "packages/pkg/scripts/build.mjs",
  ];
  const past = new Date(Date.now() - 3_600_000);
  for (const input of inputs) {
    mkdirSync(path.dirname(path.join(repo, input)), { recursive: true });
    writeFileSync(path.join(repo, input), "");
    utimesSync(path.join(repo, input), past, past);
  }
  mkdirSync(path.join(pkg, "dist"));
  for (const built of ["a.js", "a.d.ts", "typemark.wasm"]) writeFileSync(path.join(pkg, "dist", built), "");
  assert.deepEqual(guard.distProblems(pkg), [], "a fresh build");
  const listed = new Set([...guard.sources(pkg).values()].flat());
  for (const input of inputs) {
    const file = path.join(repo, input);
    assert.ok(listed.has(file), `${input} is a source of dist/`);
    const later = new Date(Date.now() + 60_000);
    utimesSync(file, later, later);
    const problems = guard.distProblems(pkg);
    assert.ok(
      problems.some((p) => p.endsWith(`older than ${path.relative(pkg, file)}`)),
      `touching ${input} makes dist/ stale: ${JSON.stringify(problems)}`,
    );
    utimesSync(file, past, past);
  }
  assert.deepEqual(guard.distProblems(pkg), []);
});

test("the WebAssembly module depends on no crate from a registry, so building it needs no network", () => {
  const result = spawnSync("cargo", ["metadata", "--format-version", "1", "--locked", "--offline"], {
    cwd: repoDir,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  const metadata = JSON.parse(result.stdout) as {
    packages: { id: string; name: string; source: string | null }[];
    resolve: { nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
  };
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  /** The packages a package needs to build, following normal dependencies. */
  const closure = (name: string): string[] => {
    const start = metadata.packages.find((p) => p.name === name);
    assert.ok(start, name);
    const seen = new Set<string>();
    const stack = [start.id];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const dep of nodes.get(id)?.deps ?? []) {
        if (dep.dep_kinds.some((k) => k.kind === null)) stack.push(dep.pkg);
      }
    }
    return [...seen];
  };
  const wasm = closure("typemark-wasm").map((id) => packages.get(id));
  assert.deepEqual(
    wasm.filter((p) => p?.source !== null).map((p) => p?.name),
    [],
    "only path crates of this repository",
  );
  // The Rust binary for the differential tests does use registry crates
  // (through the language server); they must be in cargo's cache, as the
  // README says.
  assert.ok(closure("typemark-cli").some((id) => packages.get(id)?.source !== null));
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
