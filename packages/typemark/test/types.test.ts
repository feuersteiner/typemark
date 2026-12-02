// The declared types against spec/tree.schema.json and spec/diagnostics.json,
// in three ways:
//
// 1. src/tree.ts is exactly what scripts/generate-types.mjs generates from
//    the spec.
// 2. The shipped declarations (dist/tree.d.ts) describe exactly the types the
//    schema describes, as read by test/schema-shape.ts, a reader of the
//    schema written separately from the generator: the same nodes, variants,
//    members, optionality and value types, objects and aliases, and exactly
//    the codes of spec/diagnostics.json.
// 3. Every fixture's expected JSON output type-checks as a `Typemark` under
//    strict settings, so the declarations accept every real tree.
//
// test/schema-mutations.test.ts shows that both the generator and the
// reader refuse or change with every mutation of the schema;
// test/consumer-types.ts adds checks written from a consumer's side.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import ts from "typescript";

import { declarationShape, schemaShape } from "./schema-shape.js";
import { fixtures, packageDir, repoDir } from "./support.js";

const schema: unknown = JSON.parse(readFileSync(path.join(repoDir, "spec", "tree.schema.json"), "utf8"));
const diagnostics: unknown = JSON.parse(readFileSync(path.join(repoDir, "spec", "diagnostics.json"), "utf8"));

const compilerOptions: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  // What a consumer may have: the ES2022 library only, no DOM, no Node.js
  // types. The shipped declarations must compile with that alone.
  lib: ["lib.es2022.d.ts"],
  types: [],
  skipLibCheck: false,
};

test("the shipped declarations compile with only the ES2022 library", () => {
  const dir = path.join(packageDir, "build", "consumer");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "consumer.ts");
  writeFileSync(
    file,
    `import * as node from "../../dist/node.js";
import * as browser from "../../dist/browser.js";
export const fromNode: node.Typemark = node.parse("# T\\n");
export const fromBrowser: browser.Typemark | null = browser.html("# T\\n") === null ? null : browser.parse("# T\\n");
export const root: node.FileOptions = { root: { href: "file:///notes/", protocol: "file:" } };
export const reason: node.TypemarkErrorReason = new node.TypemarkError("core-failed", "x").reason;
`,
  );
  const program = ts.createProgram([file], compilerOptions);
  const problems = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  assert.deepEqual(problems, []);
  assert.deepEqual(program.getCompilerOptions().types, [], "no ambient types");
});

test("src/tree.ts is what the generator makes from the spec", () => {
  const result = spawnSync(process.execPath, [path.join(packageDir, "scripts", "generate-types.mjs"), "--check"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("the shipped declarations describe exactly the schema's types", () => {
  // Two separate readers: one of the schema (not the generator), one of the
  // syntax of dist/tree.d.ts. Nodes with their variants, every member with
  // its optionality and value type, objects, and aliases must be equal.
  const declared = declarationShape(readFileSync(path.join(packageDir, "dist", "tree.d.ts"), "utf8"));
  const described = schemaShape(schema, diagnostics);
  assert.deepEqual(declared, described);
  assert.ok(Object.keys(described.nodes).length > 30, "every node is compared");
});

/**
 * TypeScript that declares a JSON output as a `Typemark`. Each node is its
 * own constant of the declared node type with its `type`, children first,
 * so that each node literal is checked against its declaration and each
 * child against its parent's member type. (One nested literal would be the
 * same check, but TypeScript gives up on the 64-level fixtures with
 * "Excessive stack depth comparing types".)
 */
function witness(output: unknown): string {
  const lines: string[] = [];
  const value = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(value).join(", ")}]`;
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    const members = Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${value(x)}`);
    const literal = `{ ${members.join(", ")} }`;
    const type = (v as { type?: unknown }).type;
    if (typeof type !== "string" || !("range" in v)) return literal;
    const name = `n${lines.length}`;
    lines.push(`const ${name}: Extract<Node, { type: ${JSON.stringify(type)} }> = ${literal};\n`);
    return name;
  };
  const root = value(output);
  return `${lines.join("")}export const output: Typemark = ${root};\n`;
}

test("every fixture's JSON output type-checks as a Typemark", (t) => {
  const dir = path.join(packageDir, "build", "witness");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const all = fixtures();
  const files = all.map((fixture) => {
    const file = path.join(dir, `${fixture.name}.ts`);
    const output: unknown = JSON.parse(fixture.expectedJson.toString("utf8"));
    writeFileSync(file, `import type { Node, Typemark } from "../../dist/node.js";\n${witness(output)}`);
    return file;
  });
  const program = ts.createProgram(files, compilerOptions);
  const problems = ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const where = diagnostic.file ? path.basename(diagnostic.file.fileName) : "";
    return `${where}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
  });
  t.diagnostic(`${all.length - new Set(problems.map((p) => p.split(":")[0])).size} of ${all.length} fixtures type-check`);
  assert.deepEqual(problems, []);
});
