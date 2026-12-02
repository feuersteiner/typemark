// The published declarations: every node type has a component whose `node`
// is that node's type, overrides are checked against their component's
// props, and an override for a name that is not a component is a type error.
// Each case is compiled by TypeScript against dist/ as a consumer would.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const dir = fileURLToPath(new URL("../type-tests/", import.meta.url));

const header = `
import { createElement, type ReactNode } from "react";
import type { Node, NodeType, Typemark as Tree } from "typemark";
import { Typemark, defaultComponents, type ComponentName, type ComponentProps, type Components, type Overrides } from "@typemark/react";
declare const tree: Tree;
`;

/** Compiles one file as a consumer of the built package and returns its error messages. */
function compile(name: string, source: string): string[] {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const file = `${dir}${name}.tsx`;
  writeFileSync(file, header + source);
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    jsx: ts.JsxEmit.ReactJSX,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: [],
    strict: true,
    exactOptionalPropertyTypes: true,
    noEmit: true,
    skipLibCheck: false,
  });
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const at = d.file && d.start !== undefined ? d.file.text.slice(d.start, d.start + (d.length ?? 0)) : "";
    return `${ts.flattenDiagnosticMessageText(d.messageText, "\n")} (at: ${at})`;
  });
}

test("every node type has a component whose node prop is exactly that node", () => {
  const errors = compile(
    "nodes",
    `
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type NodeProp<K extends NodeType> = ComponentProps[K] extends { node: infer N } ? N : never;
const everyNodeTypeIsAComponent: Equal<Exclude<NodeType, ComponentName>, never> = true;
const everyNodeIsItsComponentsNode: Equal<{ [K in NodeType]: Equal<NodeProp<K>, Extract<Node, { type: K }>> }[NodeType], true> = true;
const wrappers: Equal<Exclude<ComponentName, NodeType>, "properties" | "table" | "table-row" | "table-cell" | "task"> = true;
const all: Components = defaultComponents;
export { everyNodeTypeIsAComponent, everyNodeIsItsComponentsNode, wrappers, all };
`,
  );
  assert.deepEqual(errors, []);
});

test("overrides that fit their component compile", () => {
  const errors = compile(
    "valid",
    `
const Bold = ({ children }: ComponentProps["bold"]) => <b>{children}</b>;
const Link = (props: ComponentProps["link"]) =>
  props.node.destination.startsWith("https:") ? <a href={props.node.destination} rel="external">{props.children}</a> : createElement(defaultComponents.link, props);
const Section = ({ node, children }: ComponentProps["section"]): ReactNode => <section data-depth={node.depth}>{children}</section>;
const components = { bold: Bold, link: Link, section: Section };
const overrides: Overrides = components;
export const a = <Typemark typemark={tree} components={{ bold: Bold, text: ({ node }) => node.value.toUpperCase() }} />;
export const b = <Typemark typemark={tree} components={components} renderInvalid />;
export const c = <Typemark typemark={tree} components={overrides} />;
export const d = <Typemark typemark={tree} />;
`,
  );
  assert.deepEqual(errors, []);
});

const invalid: [string, string, RegExp][] = [
  ["an unknown name in an object literal", `export const x = <Typemark typemark={tree} components={{ bold: () => null, boldface: () => null }} />;`, /boldface/],
  ["an unknown name in a variable", `const components = { bold: () => null, paragraphs: () => null };\nexport const x = <Typemark typemark={tree} components={components} />;`, /paragraphs/],
  ["only unknown names", `export const x = <Typemark typemark={tree} components={{ strong: () => null }} />;`, /strong/],
  ["an override for the wrong node", `const Bold = (props: { node: { type: "text"; value: string } }) => props.node.value;\nexport const x = <Typemark typemark={tree} components={{ bold: Bold }} />;`, /bold|Bold/],
  ["a prop that the component is not given", `const Text = (props: { node: ComponentProps["text"]["node"]; children: ReactNode }) => props.children;\nexport const x = <Typemark typemark={tree} components={{ text: Text }} />;`, /children/],
  ["a missing tree", `export const x = <Typemark components={{}} />;`, /typemark/],
  ["an overrideLevels that is not a number", `export const x = <Typemark typemark={tree} overrideLevels="3" />;`, /overrideLevels/],
];

for (const [what, source, mention] of invalid) {
  test(`${what} is a type error`, () => {
    const errors = compile("invalid", source);
    assert.ok(errors.length > 0, "expected a type error");
    assert.ok(errors.some((message) => mention.test(message)), errors.join("\n---\n"));
  });
}
