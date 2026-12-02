// A headless DOM (jsdom) as the global window and document, for the client
// rendering tests. Imported before react-dom/client, which looks for a DOM
// when it loads.

import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
const globals = globalThis as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.IS_REACT_ACT_ENVIRONMENT = true;

export const window = dom.window;
