// @ts-check
// Builds the package into dist/: the WebAssembly core from
// crates/typemark-wasm (with cargo, for wasm32-unknown-unknown) and the
// JavaScript and declarations from src/ (with tsc).
//
//   node scripts/build.mjs
//
// Needs cargo with the wasm32-unknown-unknown target
// (`rustup target add wasm32-unknown-unknown`) and the dev dependencies
// (`npm ci`).

import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const dist = fileURLToPath(new URL("../dist/", import.meta.url));

/**
 * Runs a command in the package directory and returns its standard output.
 * @param {string} command
 * @param {string[]} args
 */
function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: packageDir,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stdout.write(result.stdout);
    throw new Error(`${command} ${args.join(" ")} failed with status ${result.status}`);
  }
  return result.stdout;
}

rmSync(dist, { recursive: true, force: true });

// The module, with the `wasm` profile of the workspace's Cargo.toml. Its
// path comes from cargo's own report, so CARGO_TARGET_DIR is respected. The
// crate depends on no crate from a registry (a test checks this), so the
// build is `--locked --offline`: it never changes Cargo.lock or reaches the
// network.
const messages = run("cargo", [
  "build",
  "--locked",
  "--offline",
  "--package",
  "typemark-wasm",
  "--lib",
  "--profile",
  "wasm",
  "--target",
  "wasm32-unknown-unknown",
  "--message-format",
  "json-render-diagnostics",
]);
let wasm;
for (const line of messages.split("\n")) {
  if (!line.startsWith("{")) continue;
  const message = JSON.parse(line);
  if (message.reason === "compiler-artifact" && message.target?.name === "typemark_wasm") {
    wasm = message.filenames.find((/** @type {string} */ f) => f.endsWith(".wasm")) ?? wasm;
  }
}
if (!wasm) throw new Error("cargo reported no typemark_wasm .wasm file");

const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
run(process.execPath, [tsc, "-p", "tsconfig.json"]);
copyFileSync(wasm, path.join(dist, "typemark.wasm"));
process.stdout.write(`built dist/ with ${path.relative(packageDir, wasm)}\n`);
