// A headless DOM (jsdom) as the browser globals that Svelte's client runtime
// uses. Imported before anything that loads Svelte.

import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
const globals = globalThis as Record<string, unknown>;
const source = dom.window as unknown as Record<string, unknown>;
for (const name of ["window", "document", "customElements", "Node", "Element", "HTMLElement", "Text", "Comment", "DocumentFragment", "HTMLTemplateElement"]) {
  globals[name] = source[name];
}

export const window = dom.window;
