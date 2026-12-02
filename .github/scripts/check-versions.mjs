#!/usr/bin/env node
// Checks that every crate and npm package the release workflow publishes has
// the same version, and that their dependencies on each other ask for it.
//
//   node .github/scripts/check-versions.mjs 0.1.0   # the version of a tag v0.1.0
//   node .github/scripts/check-versions.mjs         # only that they agree
//
// The release workflow runs it with the tag's version and fails when any
// manifest differs; pull-request CI runs it without one. Node.js 18 or later,
// no dependencies.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The crates published to crates.io, in publishing order, and the one shipped inside the npm package. */
export const CRATES = ["typemark", "typemark-lsp", "typemark-cli"];
const SHIPPED_CRATES = ["typemark-wasm"];
/** The npm packages published, in publishing order, by directory. */
export const PACKAGES = ["typemark", "react", "svelte"];

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

function read(...parts) {
  return readFileSync(path.join(repoDir, ...parts), "utf8");
}

/** The lines of one table of a Cargo manifest, such as `[package]`. */
function table(manifest, name) {
  const lines = manifest.split(/\r?\n/);
  const start = lines.indexOf(`[${name}]`);
  if (start < 0) return [];
  const end = lines.findIndex((line, i) => i > start && line.startsWith("["));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

function main() {
  const wanted = process.argv[2];
  if (process.argv.length > 3 || (wanted !== undefined && !SEMVER.test(wanted))) {
    console.error("usage: check-versions.mjs [MAJOR.MINOR.PATCH[-PRERELEASE]]");
    process.exit(2);
  }
  const found = [];
  const record = (where, version) => found.push({ where, version });
  const problems = [];

  for (const crate of [...CRATES, ...SHIPPED_CRATES]) {
    const file = `crates/${crate}/Cargo.toml`;
    const manifest = read("crates", crate, "Cargo.toml");
    const pkg = table(manifest, "package");
    const name = pkg.map((l) => /^name = "([^"]+)"$/.exec(l)?.[1]).find(Boolean);
    if (name !== crate) problems.push(`${file}: package name is ${name}, not ${crate}`);
    record(`${file} [package] version`, pkg.map((l) => /^version = "([^"]+)"$/.exec(l)?.[1]).find(Boolean));
    // Dependencies on the other crates of the workspace ask for this version.
    for (const section of ["dependencies", "dev-dependencies", "build-dependencies"]) {
      for (const line of table(manifest, section)) {
        const dep = /^([a-z0-9_-]+) = \{.*\bpath = "[^"]*".*\}$/.exec(line);
        if (!dep) continue;
        const version = /\bversion = "([^"]+)"/.exec(line)?.[1];
        record(`${file} [${section}] ${dep[1]}`, version);
      }
    }
  }

  // Cargo.lock, so that --locked builds of the release succeed.
  const lock = read("Cargo.lock");
  for (const crate of [...CRATES, ...SHIPPED_CRATES]) {
    const entry = new RegExp(`\\[\\[package\\]\\]\\r?\\nname = "${crate}"\\r?\\nversion = "([^"]+)"`).exec(lock);
    record(`Cargo.lock ${crate}`, entry?.[1]);
  }

  for (const dir of PACKAGES) {
    const file = `packages/${dir}/package.json`;
    const manifest = JSON.parse(read("packages", dir, "package.json"));
    record(`${file} version`, manifest.version);
    for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (name !== "typemark") continue;
      // A converter asks for the typemark release it was built and tested with.
      const version = /^\^(.+)$/.exec(range)?.[1];
      if (!version) problems.push(`${file}: peerDependencies.typemark is ${range}, not ^VERSION`);
      record(`${file} peerDependencies.typemark (^)`, version);
    }
    const lockfile = JSON.parse(read("packages", dir, "package-lock.json"));
    record(`packages/${dir}/package-lock.json version`, lockfile.version);
    record(`packages/${dir}/package-lock.json packages[""].version`, lockfile.packages?.[""]?.version);
    if (lockfile.packages?.["../typemark"] !== undefined) {
      record(`packages/${dir}/package-lock.json packages["../typemark"].version`, lockfile.packages["../typemark"].version);
    }
  }

  const reference = wanted ?? found[0].version;
  for (const { where, version } of found) {
    const ok = version === reference;
    console.log(`${ok ? "ok  " : "FAIL"} ${where}: ${version ?? "(missing)"}`);
    if (!ok) problems.push(`${where} is ${version ?? "missing"}, not ${reference}`);
  }
  if (!SEMVER.test(reference ?? "")) problems.push(`${reference} is not a version`);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-versions: ${problem}`);
    process.exit(1);
  }
  console.log(`check-versions: every published manifest has version ${reference}`);
}

main();
