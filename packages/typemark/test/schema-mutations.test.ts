// Mutation tests of the two readers of the schema: scripts/generate-types.mjs
// (which writes src/tree.ts) and test/schema-shape.ts (which the structural
// test compares the shipped declarations against).
//
// For every position of spec/tree.schema.json, found by walking the schema
// itself, and for each of a broad list of JSON Schema 2020-12 keywords, the
// keyword is injected or its value changed; every existing keyword is also
// deleted, and every const, enum, required and $ref value is changed. Then:
//
// - the generator must refuse the mutated schema or produce different
//   declarations: different code for a keyword that can carry a type,
//   different doc comments only for a documentation keyword;
// - the schema reader must refuse it or describe a shape different from
//   the shipped declarations, except for a documentation-only change, which
//   it must accept with the same shape.
//
// So a schema change can only leave the declarations unchanged if it is a
// change of documentation, and both readers agree on that.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { declarationShape, isUnsupported, schemaShape, type Shape } from "./schema-shape.js";
import { packageDir, repoDir } from "./support.js";

const generator = (await import(
  pathToFileURL(path.join(packageDir, "scripts", "generate-types.mjs")).href
)) as typeof import("../scripts/generate-types.mjs");

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const schema = JSON.parse(readFileSync(path.join(repoDir, "spec", "tree.schema.json"), "utf8")) as JsonObject;
const diagnostics = JSON.parse(readFileSync(path.join(repoDir, "spec", "diagnostics.json"), "utf8")) as JsonObject;
const baseline = generator.generate(schema, diagnostics);
const declared = declarationShape(readFileSync(path.join(packageDir, "dist", "tree.d.ts"), "utf8"));

/** JSON Schema 2020-12 keywords, applicators, validation and structure. */
const KEYWORDS = [
  "oneOf", "anyOf", "allOf", "not", "if", "then", "else", "enum", "const", "type", "items", "prefixItems",
  "contains", "properties", "required", "additionalProperties", "patternProperties", "propertyNames",
  "unevaluatedProperties", "dependentRequired", "dependentSchemas", "minProperties", "$ref", "$defs", "$id",
  "$anchor", "minItems", "maxItems", "uniqueItems", "pattern", "minLength", "maxLength", "minimum", "format",
  "default", "examples", "title", "description", "$comment",
];

/** A value to inject for a keyword that is absent. */
const INJECT: Record<string, Json> = {
  oneOf: [{ required: ["alt"] }], anyOf: [{ type: "string" }], allOf: [{ required: ["alt"] }], not: { type: "null" },
  if: { const: null }, then: { type: "null" }, else: { type: "null" }, enum: [null], const: null, type: "string",
  items: { type: "string" }, prefixItems: [{ type: "string" }], contains: { type: "string" },
  properties: { extra: { type: "string" } }, required: ["extra"], additionalProperties: true,
  patternProperties: { "^x": { type: "string" } }, propertyNames: { pattern: "^a" }, unevaluatedProperties: false,
  dependentRequired: { a: ["b"] }, dependentSchemas: { a: { required: ["b"] } }, minProperties: 1,
  $ref: "#/$defs/range", $defs: { zz: { type: "string" } }, $id: "x", $anchor: "x", minItems: 2, maxItems: 3,
  uniqueItems: true, pattern: "^x$", minLength: 2, maxLength: 3, minimum: 0, format: "uri", default: null,
  examples: ["x"], title: "Injected", description: "Injected.", $comment: "injected",
};

/** Other values for a keyword that is present. */
function alternatives(keyword: string, current: Json): Json[] {
  const changed = (values: Json[]) => values.filter((v) => JSON.stringify(v) !== JSON.stringify(current));
  switch (keyword) {
    case "const":
      return [typeof current === "string" ? `${current}x` : typeof current === "boolean" ? !current : "x"];
    case "enum": {
      const list = current as Json[];
      return changed([[...list, "zz"], list.slice(0, -1), ["zz", ...list.slice(1)]]).filter((v) => (v as Json[]).length > 0);
    }
    case "required": {
      const list = current as Json[];
      return [...list.map((_, i) => list.filter((__, j) => j !== i)), [...list, "zz-missing"]];
    }
    case "$ref":
      return changed(["#/$defs/range", "#/$defs/offset", "#/$defs/text", "#/$defs/missing"]);
    case "type":
      return changed(["string", "boolean", "null", "array", "object", "integer", ["string", "null"], ["boolean", "null"]]);
    case "oneOf": {
      const list = current as Json[];
      return [...(list.length > 1 ? [list.slice(0, -1)] : []), [...list, { type: "string" }]];
    }
    case "properties":
      return [{ ...(current as JsonObject), extra: { type: "string" } }];
    case "$defs":
      return [{ ...(current as JsonObject), zz: { type: "string" } }];
    case "minLength":
    case "maxLength":
    case "minItems":
    case "maxItems":
      return [(current as number) + 1];
    case "uniqueItems":
      return [false];
    case "pattern":
    case "title":
    case "description":
    case "$comment":
      return [`${String(current)} changed`];
    case "$schema":
      return ["http://json-schema.org/draft-07/schema#"];
    case "additionalProperties":
      return changed([true, {}, false]);
    default:
      return changed([INJECT[keyword] ?? "x", {}]);
  }
}

/** Every schema object, as a path from the root, found by walking the schema. */
function positions(node: Json, at: (string | number)[] = []): (string | number)[][] {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return [];
  const out = [at];
  for (const map of ["$defs", "properties", "patternProperties", "dependentSchemas"]) {
    const value = node[map];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [name, sub] of Object.entries(value)) out.push(...positions(sub, [...at, map, name]));
    }
  }
  for (const single of ["items", "not", "if", "then", "else", "contains", "additionalProperties", "propertyNames"]) {
    out.push(...positions(node[single] ?? null, [...at, single]));
  }
  for (const list of ["oneOf", "anyOf", "allOf", "prefixItems"]) {
    const value = node[list];
    if (Array.isArray(value)) value.forEach((sub, i) => out.push(...positions(sub, [...at, list, i])));
  }
  return out;
}

function pointer(at: (string | number)[]): string {
  return `#${at.map((t) => `/${String(t).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("")}`;
}

/** A copy of the schema with the object at `at` changed by `change`. */
function mutate(at: (string | number)[], change: (node: JsonObject) => void): JsonObject {
  const copy = structuredClone(schema);
  let node: Json = copy;
  for (const token of at) node = (node as Record<string | number, Json>)[token] as Json;
  change(node as JsonObject);
  return copy;
}

interface Mutation {
  description: string;
  keyword: string;
  schema: JsonObject;
  diagnostics: JsonObject;
}

function schemaMutations(): Mutation[] {
  const list: Mutation[] = [];
  const add = (at: (string | number)[], keyword: string, what: string, change: (node: JsonObject) => void) => {
    list.push({ description: `${what} ${keyword} at ${pointer(at)}`, keyword, schema: mutate(at, change), diagnostics });
  };
  for (const at of positions(schema)) {
    const node = mutate(at, () => {});
    let here: Json = node;
    for (const token of at) here = (here as Record<string | number, Json>)[token] as Json;
    const object = here as JsonObject;
    for (const keyword of KEYWORDS) {
      if (keyword in object) {
        alternatives(keyword, object[keyword] as Json).forEach((value, i) =>
          add(at, keyword, `change (${i})`, (n) => {
            n[keyword] = structuredClone(value);
          }),
        );
      } else {
        add(at, keyword, "inject", (n) => {
          n[keyword] = structuredClone(INJECT[keyword] as Json);
        });
      }
    }
    for (const keyword of Object.keys(object)) {
      add(at, keyword, "delete", (n) => {
        delete n[keyword];
      });
      if (!KEYWORDS.includes(keyword)) {
        alternatives(keyword, object[keyword] as Json).forEach((value, i) =>
          add(at, keyword, `change (${i})`, (n) => {
            n[keyword] = structuredClone(value);
          }),
        );
      }
    }
  }
  return list;
}

function diagnosticsMutations(): Mutation[] {
  const codes = diagnostics["codes"] as JsonObject[];
  const first = codes[0] as JsonObject;
  const withFirst = (entry: Json): JsonObject => ({ codes: [entry, ...codes.slice(1)] });
  const cases: [string, JsonObject][] = [
    ["an extra top-level member", { ...diagnostics, version: "1" }],
    ["no codes", {}],
    ["codes not a list", { codes: {} }],
    ["an empty list", { codes: [] }],
    ["an extra member in a code", withFirst({ ...first, extra: true })],
    ["a code without parameters", withFirst({ code: first["code"] as Json, severity: first["severity"] as Json, message: first["message"] as Json })],
    ["a code that is not a name", withFirst({ ...first, code: "Not A Name" })],
    ["a renamed code", withFirst({ ...first, code: "renamed-code" })],
    ["an unknown severity", withFirst({ ...first, severity: "fatal" })],
    ["an empty message", withFirst({ ...first, message: "" })],
    ["a parameter that is not a name", withFirst({ ...first, parameters: [1] })],
    ["a repeated code", { codes: [first, ...codes] }],
    ["a removed code", { codes: codes.slice(1) }],
  ];
  return cases.map(([description, mutated]) => ({ description: `diagnostics.json: ${description}`, keyword: "codes", schema, diagnostics: mutated }));
}

/** Declarations without comments, to tell code changes from doc changes. */
function code(text: string): string {
  return text
    .replace(/\/\*\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("//"))
    .join("\n");
}

type Outcome = "refused" | "same" | "code changed" | "docs changed";

function generatorOutcome(m: Mutation): Outcome {
  let output: string;
  try {
    output = generator.generate(m.schema, m.diagnostics);
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith("generate-types: "))) throw error;
    return "refused";
  }
  if (output === baseline) return "same";
  return code(output) === code(baseline) ? "docs changed" : "code changed";
}

function readerShape(m: Mutation): Shape | "refused" {
  try {
    return schemaShape(m.schema, m.diagnostics);
  } catch (error) {
    if (!isUnsupported(error)) throw error;
    return "refused";
  }
}

const isDoc = (keyword: string) => generator.DOC_KEYWORDS.includes(keyword);

test("the schema reader describes the shipped declarations before any mutation", () => {
  assert.deepEqual(schemaShape(schema, diagnostics), declared);
});

test("every mutation of the schema is refused or changes the declarations, in both readers", (t) => {
  const all = [...schemaMutations(), ...diagnosticsMutations()];
  const counts = new Map<string, number>();
  const failed: string[] = [];
  for (const m of all) {
    const outcome = generatorOutcome(m);
    const shape = readerShape(m);
    const readerSame = shape !== "refused" && isDeepStrictEqual(shape, declared);
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    if (isDoc(m.keyword)) {
      if (outcome !== "refused" && outcome !== "docs changed") failed.push(`generator: ${m.description}: ${outcome}`);
      if (outcome === "docs changed" && !readerSame) failed.push(`reader: ${m.description}: a documentation change altered or refused the shape`);
      if (outcome === "refused" && readerSame) failed.push(`reader: ${m.description}: accepted what the generator refuses`);
    } else {
      if (outcome !== "refused" && outcome !== "code changed") failed.push(`generator: ${m.description}: ${outcome}`);
      if (readerSame) failed.push(`reader: ${m.description}: same shape as the declarations`);
    }
  }
  t.diagnostic(
    `${all.length} mutations: ${[...counts].map(([k, v]) => `${v} ${k}`).join(", ")}; ${positions(schema).length} positions, ${KEYWORDS.length} keywords`,
  );
  assert.deepEqual(failed, []);
  assert.ok(all.length > 11_000, "a broad mutation set, as the README says");
});

test("the reviewer's three repros are caught by both readers", () => {
  const repros: [string, (s: JsonObject) => void][] = [
    ["oneOf on image", (s) => (((s["$defs"] as JsonObject)["image"] as JsonObject)["oneOf"] = [{ required: ["alt"] }])],
    ["enum on text", (s) => (((s["$defs"] as JsonObject)["text"] as JsonObject)["enum"] = [null])],
    [
      "if/then next to a $ref on image width",
      (s) =>
        ((((s["$defs"] as JsonObject)["image"] as JsonObject)["properties"] as JsonObject)["width"] = {
          $ref: "#/$defs/dimension",
          if: { const: null },
          then: { type: "null" },
        }),
    ],
    [
      "a node type that is an enum",
      (s) => ((((s["$defs"] as JsonObject)["text"] as JsonObject)["properties"] as JsonObject)["type"] = { enum: ["text"] }),
    ],
  ];
  for (const [name, change] of repros) {
    const mutated = structuredClone(schema);
    change(mutated);
    const m = { description: name, keyword: "repro", schema: mutated, diagnostics };
    assert.equal(generatorOutcome(m), "refused", name);
    assert.equal(readerShape(m), "refused", name);
  }
});
