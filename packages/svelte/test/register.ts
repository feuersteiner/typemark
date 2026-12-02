// Registers the loader that compiles .svelte files, for `node --import`.
// Components are compiled for the browser when `svelte` itself resolves to
// its browser build, which is when Node.js runs with `--conditions=browser`.

import { register } from "node:module";

const generate = import.meta.resolve("svelte").endsWith("/index-client.js") ? "client" : "server";
register("./svelte-loader.ts", import.meta.url, { data: { generate } });
