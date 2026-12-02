// Writes the server rendering of every valid fixture as JSON, by name, to
// the file named by the first argument. The client tests run this in a
// separate Node.js process, because there the components are compiled for
// the browser.

import { writeFileSync } from "node:fs";
import { renderHtml, validFixtures } from "../support.ts";

const [file] = process.argv.slice(2);
if (file === undefined) throw new Error("usage: server-render.ts <output.json>");
writeFileSync(file, JSON.stringify(Object.fromEntries(validFixtures.map((fixture) => [fixture.name, renderHtml(fixture.typemark)]))));
