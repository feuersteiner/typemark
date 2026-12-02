// Renders a document with a typed table on the client, in a process of its
// own (React reads NODE_ENV when it loads), and prints what React logged as
// a JSON array: node table-warning.js <document.json>

import { readFileSync } from "node:fs";
import { format } from "node:util";

const messages: string[] = [];
console.error = (...args: unknown[]) => void messages.push(format(...args));
console.warn = (...args: unknown[]) => void messages.push(format(...args));

const [file] = process.argv.slice(2);
if (file === undefined) throw new Error("usage: table-warning.js <document.json>");
const { window } = await import("../dom-globals.js");
const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { Typemark } = await import("@typemark/react");
const globals = globalThis as Record<string, unknown>;
globals.IS_REACT_ACT_ENVIRONMENT = false;
const container = window.document.createElement("div");
const root = createRoot(container);
flushSync(() => root.render(createElement(Typemark, { typemark: JSON.parse(readFileSync(file, "utf8")) })));
process.stdout.write(`${JSON.stringify({ messages, table: container.querySelector("table") !== null })}\n`);
