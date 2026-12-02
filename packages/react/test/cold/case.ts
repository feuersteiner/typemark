// One cold render, in a fresh process: node case.js <cases.json> <index>.
// Renders one document once, in one way, with one set of overrides, and
// prints the outcome as a JSON line. A fresh process is the case that needs
// the most stack: nothing is compiled yet, so every frame is the
// interpreter's, as on a page load or a server's first request.

import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { format } from "node:util";

export type Path = "server-static" | "server-string" | "client" | "hydrate";
export type Mode = "wrap" | "direct";

export interface ColdCase {
  readonly document: string;
  readonly path: Path;
  /** The overridden components, and how each override renders. */
  readonly overrides: readonly string[];
  readonly mode: Mode;
  /** For "hydrate": the file holding the server HTML to hydrate. */
  readonly server?: string;
}

export interface ColdResult {
  readonly status: "ok" | "depth-error" | "wrong" | "crash";
  readonly detail: string;
  /** For a server case that rendered: the file holding its HTML, for the hydrate case. */
  readonly html?: string;
}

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

let result: ColdResult;
try {
  if (spec.path === "client" || spec.path === "hydrate") await import("../dom-globals.js");
  const { createElement } = await import("react");
  const { Typemark, defaultComponents } = await import("@typemark/react");
  const { compareHtml, compareNodes } = await import("../html-compare.js");
  const { react } = await import("../react-style.js");
  const defaults = defaultComponents as unknown as Record<string, (props: object) => unknown>;
  const components = Object.fromEntries(
    spec.overrides.map((name) => {
      const Default = defaults[name] as (props: object) => unknown;
      return [name, spec.mode === "wrap" ? (props: object) => createElement(Default as never, props) : (props: object) => Default(props)];
    }),
  );
  const element = createElement(Typemark, { typemark: document.typemark as never, components });
  if (spec.path === "server-static" || spec.path === "server-string") {
    const server = await import("react-dom/server");
    const html = spec.path === "server-static" ? server.renderToStaticMarkup(element) : server.renderToString(element);
    compareHtml(html, document.expected, react, spec.document);
    const output = `${file}-${index}.html`;
    writeFileSync(output, html);
    result = { status: "ok", detail: "", html: output };
  } else {
    const { act } = await import("react");
    const client = await import("react-dom/client");
    const { window } = await import("../dom-globals.js");
    const container = window.document.createElement("div");
    const errors: unknown[] = [];
    if (spec.path === "client") {
      const root = client.createRoot(container, { onUncaughtError: (error) => void errors.push(error) });
      await act(async () => root.render(element));
    } else {
      container.innerHTML = readFileSync(spec.server ?? "", "utf8");
      await act(async () => client.hydrateRoot(container, element, { onRecoverableError: (error) => void errors.push(error), onUncaughtError: (error) => void errors.push(error) }));
    }
    const depthError = errors.find((error) => error instanceof Error && error.name === "TypemarkDepthError");
    if (depthError instanceof Error) finish({ status: "depth-error", detail: depthError.message });
    if (errors.length > 0) finish({ status: "crash", detail: String(errors[0]) });
    compareNodes(container.childNodes, document.expected, spec.document, { imagePreloads: true });
    result = { status: "ok", detail: "" };
  }
} catch (error) {
  if (error instanceof Error && error.name === "TypemarkDepthError") result = { status: "depth-error", detail: error.message };
  else if (error instanceof Error && error.name === "AssertionError") result = { status: "wrong", detail: error.message.slice(0, 300) };
  else result = { status: "crash", detail: String(error).slice(0, 300) };
}
finish(result);
