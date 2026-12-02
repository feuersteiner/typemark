// @ts-check
// Fails when dist/ is missing or older than what it is built from, so that
// `npm pack` and `npm publish` (through `prepack`) never ship a package
// without its compiled files or with stale ones. Run `npm run build` first.
//
//   node scripts/check-dist.mjs [PACKAGE_DIR]
//
// Checked: dist/typemark.wasm, and dist/NAME.js and dist/NAME.d.ts for every
// src/NAME.ts, each at least as new as its sources. The module's sources are
// the Rust crates it is built from and the workspace's Cargo files, when the
// package sits in the repository.

import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The problems with a package's dist/, as messages; empty when there are none.
 * @param {string} packageDir
 * @returns {string[]}
 */
export function distProblems(packageDir) {
  /** @type {string[]} */
  const problems = [];
  const mtime = (/** @type {string} */ file) => statSync(file).mtimeMs;
  /** @param {string} built @param {string[]} sources */
  const check = (built, sources) => {
    const file = path.join(packageDir, built);
    if (!existsSync(file)) {
      problems.push(`${built} is missing`);
      return;
    }
    const newest = sources.find((source) => mtime(source) > mtime(file));
    if (newest !== undefined) {
      problems.push(`${built} is older than ${path.relative(packageDir, newest)}`);
    }
  };
  const src = path.join(packageDir, "src");
  for (const name of readdirSync(src).filter((f) => f.endsWith(".ts"))) {
    const module = name.slice(0, -".ts".length);
    check(`dist/${module}.js`, [path.join(src, name)]);
    check(`dist/${module}.d.ts`, [path.join(src, name)]);
  }
  const repo = path.resolve(packageDir, "..", "..");
  const wasmSources = ["crates/typemark", "crates/typemark-wasm"]
    .map((crate) => path.join(repo, crate))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => files(dir).filter((f) => f.endsWith(".rs") || f.endsWith("Cargo.toml")))
    .filter((f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.includes(`${path.sep}fuzz${path.sep}`));
  const lock = path.join(repo, "Cargo.lock");
  check("dist/typemark.wasm", existsSync(lock) ? [...wasmSources, lock] : wasmSources);
  return problems;
}

/** Every file below a directory. */
function files(/** @type {string} */ dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packageDir = path.resolve(process.argv[2] ?? fileURLToPath(new URL("..", import.meta.url)));
  const problems = distProblems(packageDir);
  if (problems.length > 0) {
    process.stderr.write(`dist/ is not ready to pack; run \`npm run build\`:\n${problems.map((p) => `  ${p}\n`).join("")}`);
    process.exitCode = 1;
  }
}
