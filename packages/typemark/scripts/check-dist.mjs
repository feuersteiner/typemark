// @ts-check
// Fails when dist/ is missing or older than what it is built from, so that
// `npm pack` and `npm publish` (through `prepack`) never ship a package
// without its compiled files or with stale ones. Run `npm run build` first.
//
//   node scripts/check-dist.mjs [PACKAGE_DIR]
//
// What each built file is built from (see `sources`):
// - dist/NAME.js and dist/NAME.d.ts: src/NAME.ts, tsconfig.json and
//   scripts/build.mjs;
// - dist/typemark.wasm: everything below src/ of crates/typemark and
//   crates/typemark-wasm, their Cargo.toml and build.rs, the workspace's
//   Cargo.toml (which holds the `wasm` profile) and Cargo.lock, the
//   toolchain files rust-toolchain and rust-toolchain.toml, .cargo/config
//   and .cargo/config.toml, and scripts/build.mjs.
// Files in that list that do not exist are skipped.

import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Every file below a directory, or none if it does not exist. */
function files(/** @type {string} */ dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * Each built file of the package with the files it is built from.
 * @param {string} packageDir
 * @returns {Map<string, string[]>} built file (relative to the package) -> source paths
 */
export function sources(packageDir) {
  const repo = path.resolve(packageDir, "..", "..");
  const build = path.join(packageDir, "scripts", "build.mjs");
  const tsconfig = path.join(packageDir, "tsconfig.json");
  /** @type {Map<string, string[]>} */
  const out = new Map();
  const src = path.join(packageDir, "src");
  for (const name of existsSync(src) ? readdirSync(src).filter((f) => f.endsWith(".ts")) : []) {
    const module = name.slice(0, -".ts".length);
    const inputs = [path.join(src, name), tsconfig, build];
    out.set(`dist/${module}.js`, inputs);
    out.set(`dist/${module}.d.ts`, inputs);
  }
  const crates = ["crates/typemark", "crates/typemark-wasm"].flatMap((crate) => [
    ...files(path.join(repo, crate, "src")),
    path.join(repo, crate, "Cargo.toml"),
    path.join(repo, crate, "build.rs"),
  ]);
  const workspace = [
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain",
    "rust-toolchain.toml",
    ".cargo/config",
    ".cargo/config.toml",
  ].map((f) => path.join(repo, f));
  out.set("dist/typemark.wasm", [...crates, ...workspace, build]);
  return out;
}

/**
 * The problems with a package's dist/, as messages; empty when there are none.
 * @param {string} packageDir
 * @returns {string[]}
 */
export function distProblems(packageDir) {
  /** @type {string[]} */
  const problems = [];
  for (const [built, inputs] of sources(packageDir)) {
    const file = path.join(packageDir, built);
    if (!existsSync(file)) {
      problems.push(`${built} is missing`);
      continue;
    }
    const time = statSync(file).mtimeMs;
    const newer = inputs.find((input) => existsSync(input) && statSync(input).mtimeMs > time);
    if (newer !== undefined) problems.push(`${built} is older than ${path.relative(packageDir, newer)}`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packageDir = path.resolve(process.argv[2] ?? fileURLToPath(new URL("..", import.meta.url)));
  const problems = distProblems(packageDir);
  if (problems.length > 0) {
    process.stderr.write(`dist/ is not ready to pack; run \`npm run build\`:\n${problems.map((p) => `  ${p}\n`).join("")}`);
    process.exitCode = 1;
  }
}
