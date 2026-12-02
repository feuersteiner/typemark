// The published declarations: every node type has a component whose `node`
// is that node's type, overrides are checked against their component's
// props, and an override for a name that is not a component is a type error.
// Each case is a consumer project's file, checked by svelte-check against
// dist/ as a consumer's editor would check it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { packageDir } from "./support.ts";

const dir = path.join(packageDir, "build", "type-tests");

const tsconfig = {
  compilerOptions: {
    target: "es2022",
    module: "nodenext",
    moduleResolution: "nodenext",
    lib: ["es2022", "dom"],
    types: [],
    strict: true,
    exactOptionalPropertyTypes: true,
    noEmit: true,
    skipLibCheck: false,
    verbatimModuleSyntax: true,
  },
  include: ["*.ts", "*.svelte"],
};

const script = (body: string) => `<script lang="ts">
  import type { Typemark as Tree } from "typemark";
  import { Typemark, defaultComponents, type ComponentProps, type Overrides } from "@typemark/svelte";
  import Bold from "./Bold.svelte";
  let { tree }: { tree: Tree } = $props();
${body}
</script>
`;

const files: Record<string, string> = {
  "Bold.svelte": `<script lang="ts">
  import type { ComponentProps } from "@typemark/svelte";
  let { children }: ComponentProps["bold"] = $props();
</script>

<b>{@render children()}</b>
`,
  "Text.svelte": `<script lang="ts">
  import type { ComponentProps } from "@typemark/svelte";
  let { node }: ComponentProps["text"] = $props();
</script>

{node.value.toUpperCase()}
`,
  "WrongNode.svelte": `<script lang="ts">
  let { node }: { node: { type: "text"; value: string } } = $props();
</script>

{node.value}
`,
  "nodes.ts": `
import type { Node, NodeType } from "typemark";
import { defaultComponents, type ComponentName, type ComponentProps, type Components } from "@typemark/svelte";
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type NodeProp<K extends NodeType> = ComponentProps[K] extends { node: infer N } ? N : never;
export const everyNodeTypeIsAComponent: Equal<Exclude<NodeType, ComponentName>, never> = true;
export const everyNodeIsItsComponentsNode: Equal<{ [K in NodeType]: Equal<NodeProp<K>, Extract<Node, { type: K }>> }[NodeType], true> = true;
export const wrappers: Equal<Exclude<ComponentName, NodeType>, "properties" | "table" | "table-row" | "table-cell" | "task"> = true;
export const all: Components = defaultComponents;
`,
  "Valid.svelte": `${script(`  import Text from "./Text.svelte";
  const components = { bold: Bold, text: Text };
  const overrides: Overrides = components;
  const link: ComponentProps["link"] | undefined = undefined;
  void link;
  void defaultComponents;`)}
<Typemark typemark={tree} components={{ bold: Bold }} />
<Typemark typemark={tree} {components} renderInvalid />
<Typemark typemark={tree} components={overrides} />
<Typemark typemark={tree} />
`,
  "UnknownLiteral.svelte": `${script("  void defaultComponents; const unused: ComponentProps | Overrides | undefined = undefined; void unused;")}
<Typemark typemark={tree} components={{ bold: Bold, boldface: Bold }} />
`,
  "UnknownVariable.svelte": `${script("  void defaultComponents; const unused: ComponentProps | Overrides | undefined = undefined; void unused;\n  const components = { bold: Bold, paragraphs: Bold };")}
<Typemark typemark={tree} {components} />
`,
  "OnlyUnknown.svelte": `${script("  void defaultComponents; const unused: ComponentProps | Overrides | undefined = undefined; void unused;")}
<Typemark typemark={tree} components={{ strong: Bold }} />
`,
  "WrongOverride.svelte": `${script("  void defaultComponents; const unused: ComponentProps | Overrides | undefined = undefined; void unused;\n  import WrongNode from \"./WrongNode.svelte\";")}
<Typemark typemark={tree} components={{ bold: WrongNode }} />
`,
  "MissingTree.svelte": `${script("  void defaultComponents; const unused: ComponentProps | Overrides | undefined = undefined; void unused;")}
<Typemark components={{ bold: Bold }} />
`,
};

interface Problem {
  file: string;
  line: number;
  message: string;
  text: string;
}

function svelteCheck(): Problem[] {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  const manifest = createRequire(import.meta.url).resolve("svelte-check/package.json");
  const bin = path.join(path.dirname(manifest), "bin", "svelte-check");
  const result = spawnSync(process.execPath, [bin, "--workspace", dir, "--tsconfig", path.join(dir, "tsconfig.json"), "--output", "machine"], { cwd: packageDir, encoding: "utf8" });
  const problems: Problem[] = [];
  for (const line of result.stdout.split("\n")) {
    const match = /^\d+ (?:ERROR|WARNING) "([^"]+)" (\d+):\d+ "(.*)"$/.exec(line);
    if (!match) continue;
    const [, file = "", row = "0", message = ""] = match;
    const lines = readFileSync(path.join(dir, file), "utf8").split("\n");
    problems.push({ file, line: Number(row), message, text: lines[Number(row) - 1] ?? "" });
  }
  assert.match(result.stdout, /COMPLETED/, result.stderr);
  return problems;
}

const problems = svelteCheck();
const of = (file: string) => problems.filter((p) => p.file === file);

test("every node type has a component whose node prop is exactly that node", () => {
  assert.deepEqual(of("nodes.ts"), []);
});

test("overrides that fit their component, and the components themselves, compile", () => {
  for (const file of ["Valid.svelte", "Bold.svelte", "Text.svelte", "WrongNode.svelte"]) assert.deepEqual(of(file), [], file);
});

const invalid: [string, string, RegExp][] = [
  ["an unknown name in an object literal", "UnknownLiteral.svelte", /boldface/],
  ["an unknown name in a variable", "UnknownVariable.svelte", /paragraphs|components/],
  ["only unknown names", "OnlyUnknown.svelte", /strong/],
  ["an override for the wrong node", "WrongOverride.svelte", /WrongNode|bold/],
  ["a missing tree", "MissingTree.svelte", /typemark/],
];

for (const [what, file, mention] of invalid) {
  test(`${what} is a type error`, () => {
    const found = of(file);
    assert.ok(found.length > 0, "expected a type error");
    assert.ok(found.every((p) => p.text.includes("<Typemark")), JSON.stringify(found));
    assert.ok(found.some((p) => mention.test(p.message) || mention.test(p.text)), JSON.stringify(found));
  });
}

test("the consumer files are checked at all", () => {
  assert.ok(problems.length >= invalid.length);
});
