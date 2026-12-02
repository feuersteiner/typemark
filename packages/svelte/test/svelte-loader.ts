// A Node.js module loader that compiles .svelte files with the Svelte
// compiler, as a consumer's bundler would: for the server or for the
// browser, and in development mode when Node.js runs with the
// `development` condition, as Vite's development server does (see
// register.ts). The tests import the built package, so this compiles the
// .svelte files that would ship. Compiled files are kept in
// build/svelte-cache, keyed by their source and options, because the cold
// tests start many processes; each is renamed into place once complete.

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { InitializeHook, LoadHook } from "node:module";
import { fileURLToPath } from "node:url";
import { compile, VERSION } from "svelte/compiler";

let generate: "client" | "server" = "server";
let dev = false;
const cache = new URL("../build/svelte-cache/", import.meta.url);

export const initialize: InitializeHook<{ generate: "client" | "server"; dev: boolean }> = (data) => {
  generate = data.generate;
  dev = data.dev;
};

export const load: LoadHook = async (url, context, nextLoad) => {
  if (!url.endsWith(".svelte")) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  const source = await readFile(filename, "utf8");
  const key = createHash("sha256").update(JSON.stringify([VERSION, filename, generate, dev, source])).digest("hex");
  const cached = new URL(`${key}.js`, cache);
  try {
    return { format: "module", source: await readFile(cached, "utf8"), shortCircuit: true };
  } catch {
    // Not compiled yet.
  }
  const { js, warnings } = compile(source, { filename, generate, dev });
  if (warnings.length > 0) throw new Error(`${filename}: ${warnings.map((w) => w.message).join("\n")}`);
  // Written to a file of its own, then renamed into place, which is atomic:
  // other processes compiling the same file at the same time never read a
  // partly written module.
  await mkdir(cache, { recursive: true });
  const temporary = new URL(`${key}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`, cache);
  await writeFile(temporary, js.code);
  await rename(temporary, cached);
  return { format: "module", source: js.code, shortCircuit: true };
};
