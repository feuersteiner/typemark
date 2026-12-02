// A Node.js module loader that compiles .svelte files with the Svelte
// compiler, as a consumer's bundler would: for the server, or for the
// browser (see register.ts). The tests import the built package, so this
// compiles the .svelte files that would ship.

import { readFile } from "node:fs/promises";
import type { InitializeHook, LoadHook } from "node:module";
import { fileURLToPath } from "node:url";
import { compile } from "svelte/compiler";

let generate: "client" | "server" = "server";

export const initialize: InitializeHook<{ generate: "client" | "server" }> = (data) => {
  generate = data.generate;
};

export const load: LoadHook = async (url, context, nextLoad) => {
  if (!url.endsWith(".svelte")) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  const source = await readFile(filename, "utf8");
  // Client components are compiled in development mode, in which Svelte
  // reports hydration mismatches in detail. Svelte 5.59's development mode
  // for the server fails on components rendered as another component's
  // children, so server components are compiled as for production.
  const { js, warnings } = compile(source, { filename, generate, dev: generate === "client" });
  if (warnings.length > 0) throw new Error(`${filename}: ${warnings.map((w) => w.message).join("\n")}`);
  return { format: "module", source: js.code, shortCircuit: true };
};
