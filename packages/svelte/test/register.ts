// Registers the loader that compiles .svelte files, for `node --import`.
// Components are compiled for the browser when `svelte` itself resolves to
// its browser build (Node.js runs with `--conditions=browser`), and in
// development mode when Node.js runs with `--conditions=development`, which
// selects Svelte's development runtime: a development build needs it, and
// without it server rendering throws in Svelte's element tracking.

import { register } from "node:module";

const generate = import.meta.resolve("svelte").endsWith("/index-client.js") ? "client" : "server";
const args = process.execArgv;
const dev = args.some((arg, i) => arg === "--conditions=development" || arg === "-C=development" || ((arg === "--conditions" || arg === "-C") && args[i + 1] === "development"));
register("./svelte-loader.ts", import.meta.url, { data: { generate, dev } });
