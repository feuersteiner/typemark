// One cold render, in a fresh process: node case.js <cases.json> <index>.
// Renders one document once, in one way, with one set of overrides of one
// shape, and prints the outcome as a JSON line. A fresh process is the case
// that needs the most stack: nothing is compiled yet, so every frame is the
// interpreter's, as on a page load or a server's first request. The parent
// sets NODE_ENV for the React build (development or production).

import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { Writable } from "node:stream";
import { format } from "node:util";

import type { ColdCase, ColdResult, Shape } from "./shapes.js";

const [file, index] = process.argv.slice(2);
if (file === undefined || index === undefined) throw new Error("usage: case.js <cases.json> <index>");
const input = JSON.parse(readFileSync(file, "utf8")) as { documents: Record<string, { typemark: unknown; expected: string }>; cases: ColdCase[] };
const spec = input.cases[Number(index)];
if (spec === undefined) throw new Error(`no case ${index}`);
const document = input.documents[spec.document];
if (document === undefined) throw new Error(`no document ${spec.document}`);

const messages: string[] = [];
console.error = (...args: unknown[]) => void messages.push(format(...args));
console.warn = (...args: unknown[]) => void messages.push(format(...args));

function finish(result: ColdResult): never {
  // Written synchronously: process.exit does not wait for a pending write to a pipe.
  writeSync(1, `${JSON.stringify(result)}\n`);
  process.exit(0);
}

const MARKER = /<\/?typemark-override>/g;

let result: ColdResult;
try {
  const client = spec.path === "client" || spec.path === "hydrate";
  const dom = client ? await import("../dom-globals.js") : undefined;
  const React = await import("react");
  const { createElement: h, Fragment, Suspense, createContext, memo, forwardRef, useState } = React;
  const { Typemark, defaultComponents } = await import("@typemark/react");
  const { compareHtml, compareNodes } = await import("../html-compare.js");
  const { react } = await import("../react-style.js");
  const defaults = defaultComponents as unknown as Record<string, (props: object) => never>;
  const Context = createContext(0);
  const Pass = ({ children }: { children?: unknown }) => children as never;
  const marker = (child: unknown) => h("typemark-override", null, child as never);
  const shapes: Record<Shape, (Default: (props: object) => never) => unknown> = {
    direct: (D) => (props: object) => D(props),
    wrap: (D) => (props: object) => h(D, props),
    memo: (D) => memo((props: object) => h(D, props)),
    forwardRef: (D) => forwardRef((props: object, _ref) => h(D, props)),
    hook: (D) => (props: object) => {
      useState(0);
      return h(D, props);
    },
    marker: (D) => (props: object) => marker(h(D, props)),
    fragment: (D) => (props: object) => h(Fragment, null, h(D, props)),
    passthrough: (D) => (props: object) => h(Pass, null, h(D, props)),
    provider: (D) => (props: object) => h(Context.Provider, { value: 1 }, h(D, props)),
    suspense: (D) => (props: object) => h(Suspense, { fallback: null }, h(D, props)),
    fragments2: (D) => (props: object) => h(Fragment, null, h(Fragment, null, h(D, props))),
    markers2: (D) => (props: object) => marker(marker(h(D, props))),
    markers4: (D) => (props: object) => marker(marker(marker(marker(h(D, props))))),
  };
  const components = Object.fromEntries(spec.overrides.map((name) => [name, shapes[spec.shape](defaults[name] as (props: object) => never)]));
  const props = spec.levels === undefined ? { typemark: document.typemark as never, components } : { typemark: document.typemark as never, components, overrideLevels: spec.levels };
  const element = h(Typemark, props);
  if (!client) {
    const server = await import("react-dom/server");
    let html: string;
    if (spec.path === "server-static") html = server.renderToStaticMarkup(element);
    else if (spec.path === "server-string") html = server.renderToString(element);
    else if (spec.path === "server-stream") {
      const stream = await server.renderToReadableStream(element);
      await stream.allReady;
      html = await new Response(stream).text();
    } else {
      html = await new Promise<string>((resolve, reject) => {
        let out = "";
        const sink = new Writable({ write: (chunk: Buffer, _encoding, done) => void ((out += chunk.toString()), done()) });
        sink.on("finish", () => resolve(out));
        const piped = server.renderToPipeableStream(element, { onAllReady: () => piped.pipe(sink), onShellError: reject, onError: () => undefined });
      });
    }
    compareHtml(html.replace(MARKER, ""), document.expected, react, spec.document);
    const output = `${file}-${index}.html`;
    writeFileSync(output, html);
    result = { status: "ok", detail: "", html: output };
  } else {
    const window = (dom as NonNullable<typeof dom>).window;
    const reactDom = await import("react-dom");
    const reactClient = await import("react-dom/client");
    const container = window.document.createElement("div");
    const errors: unknown[] = [];
    const options = { onUncaughtError: (error: unknown) => void errors.push(error), onRecoverableError: (error: unknown) => void errors.push(error) };
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = false;
    if (spec.path === "client") {
      const root = reactClient.createRoot(container, options);
      reactDom.flushSync(() => root.render(element));
    } else {
      container.innerHTML = readFileSync(spec.server ?? "", "utf8");
      reactClient.hydrateRoot(container, element, options);
    }
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    const depthError = errors.find((error) => error instanceof Error && error.name === "TypemarkDepthError");
    if (depthError instanceof Error) finish({ status: "depth-error", detail: depthError.message });
    if (errors.length > 0) finish({ status: "crash", detail: String(errors[0]).slice(0, 300) });
    for (const wrapper of Array.from(container.querySelectorAll("typemark-override"))) wrapper.replaceWith(...Array.from(wrapper.childNodes));
    container.normalize();
    compareNodes(container.childNodes, document.expected, spec.document, { imagePreloads: true });
    result = { status: "ok", detail: "" };
  }
} catch (error) {
  if (error instanceof Error && error.name === "TypemarkDepthError") result = { status: "depth-error", detail: error.message };
  else if (error instanceof Error && error.name === "AssertionError") result = { status: "wrong", detail: error.message.slice(0, 300) };
  else result = { status: "crash", detail: String(error).slice(0, 300) };
}
finish(result);
