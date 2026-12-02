// The declared types against spec/tree.schema.json and spec/diagnostics.json,
// in three ways:
//
// 1. src/tree.ts is exactly what scripts/generate-types.mjs generates from
//    the spec, so the declarations cannot drift from the schema.
// 2. The shipped declarations (dist/*.d.ts), read with the TypeScript
//    checker, have exactly the schema's node types, members and member
//    types, and exactly the codes of spec/diagnostics.json: nothing missing,
//    nothing extra, nothing looser.
// 3. Every fixture's expected JSON output type-checks as a `Typemark` under
//    strict settings, so the declarations accept every real tree.
//
// test/consumer-types.ts adds checks written from a consumer's side.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import ts from "typescript";

import { fixtures, packageDir, repoDir } from "./support.js";

type Schema = { [keyword: string]: any };

const schema = JSON.parse(readFileSync(path.join(repoDir, "spec", "tree.schema.json"), "utf8")) as Schema;
const codes = (
  JSON.parse(readFileSync(path.join(repoDir, "spec", "diagnostics.json"), "utf8")) as { codes: { code: string }[] }
).codes.map((c) => c.code);
const defs = schema["$defs"] as Record<string, Schema>;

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

/** Sorted tokens, so that sets compare as strings. */
function key(tokens: Set<string>): string {
  return [...tokens].sort().join(" | ");
}

/** The value tokens a schema allows. */
function schemaTokens(s: Schema): Set<string> {
  if ("$ref" in s) {
    const def = defs[String(s["$ref"]).replace("#/$defs/", "")];
    assert.ok(def, `unknown $ref ${s["$ref"]}`);
    if (def["type"] === "object") {
      const constant = def["properties"]?.type?.const;
      return new Set([constant === undefined ? `object{${Object.keys(def["properties"]).sort().join(",")}}` : `node:${constant}`]);
    }
    return schemaTokens(def);
  }
  if ("oneOf" in s) return new Set((s["oneOf"] as Schema[]).flatMap((x) => [...schemaTokens(x)]));
  if ("const" in s) return new Set([literal(s["const"])]);
  if ("enum" in s) return new Set((s["enum"] as unknown[]).map(literal));
  const types = Array.isArray(s["type"]) ? (s["type"] as string[]) : [s["type"] as string];
  return new Set(
    types.flatMap((type) => {
      switch (type) {
        case "string":
          return ["string"];
        case "boolean":
          return ["lit:true", "lit:false"];
        case "null":
          return ["null"];
        case "array":
          return [`array<${key(schemaTokens(s["items"] as Schema))}>`];
        default:
          throw new Error(`unexpected schema type ${type}`);
      }
    }),
  );
}

function literal(value: unknown): string {
  return value === null ? "null" : `lit:${JSON.stringify(value)}`;
}

/** The shipped declarations, loaded once. */
function declarations() {
  const entry = path.join(packageDir, "dist", "node.d.ts");
  const program = ts.createProgram([entry], compilerOptions);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  assert.ok(source, "dist/node.d.ts exists: build the package first");
  const moduleSymbol = checker.getSymbolAtLocation(source);
  assert.ok(moduleSymbol);
  const exported = new Map(checker.getExportsOfModule(moduleSymbol).map((s) => [s.name, s]));
  const declared = (name: string): ts.Type => {
    const symbol = exported.get(name);
    assert.ok(symbol, `the package exports a type ${name}`);
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return checker.getDeclaredTypeOfSymbol(target);
  };
  const property = (type: ts.Type, name: string): ts.Type => {
    const symbol = type.getProperty(name);
    assert.ok(symbol, `${checker.typeToString(type)} has ${name}`);
    return checker.getTypeOfSymbol(symbol);
  };
  /** The value tokens a declared type allows. */
  const tokens = (type: ts.Type): Set<string> => {
    if (type.isUnion()) return new Set(type.types.flatMap((t) => [...tokens(t)]));
    if (type.flags & ts.TypeFlags.String) return new Set(["string"]);
    if (type.isStringLiteral()) return new Set([literal(type.value)]);
    if (type.flags & ts.TypeFlags.BooleanLiteral) return new Set([`lit:${checker.typeToString(type)}`]);
    if (type.flags & ts.TypeFlags.Null) return new Set(["null"]);
    if (checker.isArrayType(type)) {
      const [element] = checker.getTypeArguments(type as ts.TypeReference);
      assert.ok(element);
      return new Set([`array<${key(tokens(element))}>`]);
    }
    if (type.flags & ts.TypeFlags.Object) {
      const discriminant = type.getProperty("type");
      if (discriminant) {
        const value = checker.getTypeOfSymbol(discriminant);
        if (value.isStringLiteral()) return new Set([`node:${value.value}`]);
      }
      return new Set([`object{${type.getProperties().map((p) => p.name).sort().join(",")}}`]);
    }
    // Anything else (any, unknown, number, ...) matches no schema token.
    return new Set([`unexpected:${checker.typeToString(type)}`]);
  };
  return { checker, declared, property, tokens };
}

/** The members and member types of a declared object type, as tokens. */
function shape(d: ReturnType<typeof declarations>, types: readonly ts.Type[]): Map<string, string> {
  const members = new Map<string, Set<string>>();
  for (const type of types) {
    for (const symbol of type.getProperties()) {
      const set = members.get(symbol.name) ?? new Set<string>();
      for (const token of d.tokens(d.checker.getTypeOfSymbol(symbol))) set.add(token);
      members.set(symbol.name, set);
    }
  }
  return new Map([...members].map(([name, set]) => [name, key(set)]));
}

/** The members and member types of a schema object, as tokens. */
function schemaShape(s: Schema): Map<string, string> {
  return new Map(Object.entries(s["properties"] as Record<string, Schema>).map(([name, p]) => [name, key(schemaTokens(p))]));
}

test("the declared types have exactly the schema's nodes, members and member types", () => {
  const d = declarations();

  // Every node type of the schema is declared, and nothing else is a node.
  const node = d.declared("Node");
  assert.ok(node.isUnion(), "Node is a union");
  const variants = new Map<string, ts.Type[]>();
  for (const member of node.types) {
    const value = d.property(member, "type");
    assert.ok(value.isStringLiteral(), `${d.checker.typeToString(member)} has a literal type`);
    variants.set(value.value, [...(variants.get(value.value) ?? []), member]);
  }
  const schemaNodes = new Map(
    Object.values(defs)
      .filter((def) => def["type"] === "object" && def["properties"]?.type?.const !== undefined)
      .map((def) => [def["properties"].type.const as string, def]),
  );
  assert.deepEqual([...variants.keys()].sort(), [...schemaNodes.keys()].sort(), "node types");
  assert.deepEqual(
    [...d.tokens(d.declared("NodeType"))].sort(),
    [...schemaNodes.keys()].map(literal).sort(),
    "NodeType",
  );

  // Each node has the schema's members with the schema's value types. The
  // variants of a node with if/then/else (layout, list) together allow what
  // the schema allows; test/consumer-types.ts checks how they narrow.
  for (const [type, def] of schemaNodes) {
    const declaredVariants = variants.get(type) ?? [];
    for (const variant of declaredVariants) {
      assert.deepEqual(
        variant.getProperties().map((p) => p.name).sort(),
        Object.keys(def["properties"]).sort(),
        `members of ${type}`,
      );
    }
    assert.deepEqual(shape(d, declaredVariants), schemaShape(def), `member types of ${type}`);
  }

  // The root and the diagnostics.
  const root = d.declared("Typemark");
  assert.deepEqual(shape(d, [root]), schemaShape(schema), "Typemark");
  const diagnostic = d.declared("Diagnostic");
  const expected = schemaShape(defs["diagnostic"] as Schema);
  expected.set("code", key(new Set(codes.map(literal))));
  assert.deepEqual(shape(d, [diagnostic]), expected, "Diagnostic, with the codes of spec/diagnostics.json");
  assert.deepEqual(shape(d, [d.declared("Range")]), schemaShape(defs["range"] as Schema), "Range");
  assert.equal(key(d.tokens(d.declared("DiagnosticCode"))), key(new Set(codes.map(literal))), "DiagnosticCode");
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
