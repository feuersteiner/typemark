// One cold render, in a fresh process:
//   node --import ./test/register.ts [--conditions=development] [--conditions=browser] test/cold/case.ts <cases.json> <index>
// Renders one document once, in one way, with one set of overrides, and
// prints the outcome as a JSON line. A fresh process is the case that needs
// the most stack: nothing is compiled yet, so every frame is the
// interpreter's, as on a page load or a server's first request. The parent
// runs development cases with the development condition, which compiles
// the components in development mode (see register.ts).

import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { format } from "node:util";

import type { ColdCase, ColdResult, Shape } from "./shapes.ts";

function finish(result: ColdResult): never {
  // Written synchronously: process.exit does not wait for a pending write to a pipe.
  writeSync(1, `${JSON.stringify(result)}\n`);
  process.exit(0);
}

const [file, index] = process.argv.slice(2);
if (file === undefined || index === undefined) throw new Error("usage: case.ts <cases.json> <index>");
const input = JSON.parse(readFileSync(file, "utf8")) as { documents: Record<string, { typemark: unknown; expected: string }>; cases: ColdCase[] };
const spec = input.cases[Number(index)];
if (spec === undefined) throw new Error(`no case ${index}`);
const document = input.documents[spec.document];
if (document === undefined) throw new Error(`no document ${spec.document}`);

const messages: string[] = [];
console.error = (...args: unknown[]) => void messages.push(format(...args));
console.warn = (...args: unknown[]) => void messages.push(format(...args));

let result: ColdResult;
try {
  const client = spec.path !== "server";
  const window = client ? (await import("../browser/dom-globals.ts")).window : undefined;
  const { Typemark, defaultComponents } = await import("@typemark/svelte");
  const { compareHtml, compareNodes } = await import("../html-compare.ts");
  const { svelte } = await import("../svelte-style.ts");
  type AnyComponent = (internals: unknown, props: Record<string, unknown>) => unknown;
  const files: Record<Shape, string> = { self: "Self", wrap: "Wrap", element: "Element", if: "If", each: "Each", snippet: "Snippet", boundary: "Boundary", heavy: "Heavy" };
  const Kind = (await import(`../components/${files[spec.shape]}.svelte`)).default as AnyComponent;
  const defaults = defaultComponents as unknown as Record<string, AnyComponent>;
  const components = Object.fromEntries(
    spec.overrides.map((name) => {
      const component = defaults[name];
      const override: AnyComponent = (internals, props) => Kind(internals, { name, component, props });
      return [name, override];
    }),
  );
  const props = { typemark: document.typemark as never, components: components as never, ...(spec.levels === undefined ? {} : { overrideLevels: spec.levels }) };
  if (!client) {
    const { render } = await import("svelte/server");
    const html = render(Typemark, { props }).body;
    compareHtml(html.replace(/<\/?typemark-override>/g, ""), document.expected, svelte, spec.document);
    const output = `${file}-${index}.html`;
    writeFileSync(output, html);
    result = { status: "ok", detail: "", html: output };
  } else {
    const { flushSync, hydrate, mount } = await import("svelte");
    const target = (window as NonNullable<typeof window>).document.createElement("div");
    if (spec.path === "client") {
      mount(Typemark, { target, props });
    } else {
      target.innerHTML = readFileSync(spec.server ?? "", "utf8");
      hydrate(Typemark, { target, props });
    }
    flushSync();
    for (const wrapper of Array.from(target.querySelectorAll("typemark-override"))) wrapper.replaceWith(...Array.from(wrapper.childNodes));
    compareNodes(target.childNodes, document.expected, spec.document);
    const reported = messages.filter((message) => !message.includes("TypemarkDepthError"));
    result = reported.length > 0 ? { status: "wrong", detail: reported.join("\n").slice(0, 300) } : { status: "ok", detail: "" };
  }
} catch (error) {
  if (error instanceof Error && error.name === "TypemarkDepthError") result = { status: "depth-error", detail: error.message };
  else if (error instanceof Error && error.name === "AssertionError") result = { status: "wrong", detail: error.message.slice(0, 300) };
  else result = { status: "crash", detail: String(error).slice(0, 300) };
}
finish(result);
