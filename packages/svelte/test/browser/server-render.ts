// Server-renders documents in a separate Node.js process, because in the
// client tests the components are compiled for the browser. Reads a JSON
// object of `Typemark` objects by name from the first argument, and writes
// the server HTML by name, as JSON, to the second.

import { readFileSync, writeFileSync } from "node:fs";
import type { Typemark } from "typemark";
import { renderHtml } from "../support.ts";

const [input, output] = process.argv.slice(2);
if (input === undefined || output === undefined) throw new Error("usage: server-render.ts <documents.json> <output.json>");
const documents = JSON.parse(readFileSync(input, "utf8")) as Record<string, Typemark>;
writeFileSync(output, JSON.stringify(Object.fromEntries(Object.entries(documents).map(([name, typemark]) => [name, renderHtml(typemark)]))));
