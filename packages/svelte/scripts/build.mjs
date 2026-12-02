// @ts-check
// Builds the package into dist/ with svelte-package, from a clean directory:
// the components as .svelte files, unchanged (their scripts stay TypeScript,
// which Svelte 5 compiles itself), the modules compiled to .js, and
// declarations for both.
//
//   node scripts/build.mjs
//
// The `typemark` package (../typemark) must be built first: its declarations
// in ../typemark/dist give this package the tree types.

import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
rmSync(new URL("../dist/", import.meta.url), { recursive: true, force: true });
const manifest = createRequire(import.meta.url).resolve("@sveltejs/package/package.json");
const bin = fileURLToPath(new URL("svelte-package.js", pathToFileURL(manifest)));
const result = spawnSync(process.execPath, [bin, "--input", "src", "--output", "dist", "--tsconfig", "tsconfig.json"], {
  cwd: packageDir,
  stdio: "inherit",
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
process.stdout.write("built dist/\n");
