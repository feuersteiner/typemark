// @ts-check
// Generates src/tree.ts, the TypeScript declarations of the JSON output, from
// spec/tree.schema.json and spec/diagnostics.json.
//
//   node scripts/generate-types.mjs          writes src/tree.ts
//   node scripts/generate-types.mjs --check  fails if src/tree.ts differs
//
// Every schema keyword is either translated or explicitly ignored because
// TypeScript cannot express it (patterns, lengths, item counts, uniqueness);
// ignored constraints are kept in doc comments. Any other keyword, or a
// shape this generator does not know, stops it with an error, so that a
// schema change cannot silently produce wrong types.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCHEMA = new URL("../../../spec/tree.schema.json", import.meta.url);
const DIAGNOSTICS = new URL("../../../spec/diagnostics.json", import.meta.url);
const OUTPUT = new URL("../src/tree.ts", import.meta.url);

/** The name of the root type: the whole JSON output. */
const ROOT = "Typemark";

/** Annotations, which carry no type. */
const ANNOTATIONS = new Set(["$schema", "title", "description"]);
/** Value constraints TypeScript cannot express; kept in doc comments. */
const CONSTRAINTS = new Set(["pattern", "minLength", "minItems", "uniqueItems"]);
/** Keywords that this generator translates. */
const STRUCTURE = new Set([
  "type",
  "const",
  "enum",
  "$ref",
  "oneOf",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "$defs",
  "if",
  "then",
  "else",
]);

/**
 * A schema object, as far as this generator reads it.
 * @typedef {{ [keyword: string]: any }} Schema
 */

/**
 * A type as a union of atoms.
 * @typedef {{ kind: "string" } | { kind: "boolean" } | { kind: "null" }
 *   | { kind: "literal", value: string | boolean | null }
 *   | { kind: "ref", name: string }
 *   | { kind: "named", name: string }
 *   | { kind: "array", items: Atom[] }} Atom
 */

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  throw new Error(`generate-types: ${message}`);
}

/** `text-value` -> `TextValue`. */
export function typeName(/** @type {string} */ defName) {
  return defName
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** Rejects keywords outside the known sets. */
function checkKeywords(/** @type {Schema} */ schema, /** @type {string} */ path) {
  for (const key of Object.keys(schema)) {
    if (!ANNOTATIONS.has(key) && !CONSTRAINTS.has(key) && !STRUCTURE.has(key)) {
      fail(`unsupported keyword "${key}" at ${path}`);
    }
  }
}

/**
 * The atoms of a schema that describes a value (not an object definition).
 * @param {Schema} schema
 * @param {string} path
 * @returns {Atom[]}
 */
function atoms(schema, path) {
  checkKeywords(schema, path);
  const kinds = ["$ref", "oneOf", "const", "enum", "type"].filter((k) => k in schema);
  if (kinds.length !== 1) {
    fail(`expected exactly one of $ref, oneOf, const, enum, type at ${path}, found ${kinds.join(", ") || "none"}`);
  }
  if ("$ref" in schema) {
    const match = /^#\/\$defs\/([a-z][a-z0-9-]*)$/.exec(schema.$ref);
    if (!match) fail(`unsupported $ref "${schema.$ref}" at ${path}`);
    return [{ kind: "ref", name: /** @type {string} */ (match[1]) }];
  }
  if ("oneOf" in schema) {
    return schema.oneOf.flatMap((/** @type {Schema} */ s, /** @type {number} */ i) => atoms(s, `${path}/oneOf/${i}`));
  }
  if ("const" in schema) return [literal(schema.const, path)];
  if ("enum" in schema) return schema.enum.map((/** @type {unknown} */ v) => literal(v, path));
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types.map((/** @type {string} */ type) => {
    switch (type) {
      case "string":
        return { kind: "string" };
      case "boolean":
        return { kind: "boolean" };
      case "null":
        return { kind: "null" };
      case "array":
        if (types.length !== 1) fail(`"array" in a list of types at ${path}`);
        if (!schema.items) fail(`array without items at ${path}`);
        return { kind: "array", items: atoms(schema.items, `${path}/items`) };
      default:
        return fail(`unsupported type "${type}" at ${path}`);
    }
  });
}

/**
 * @param {unknown} value
 * @param {string} path
 * @returns {Atom}
 */
function literal(value, path) {
  if (typeof value === "string" || typeof value === "boolean" || value === null) {
    return { kind: "literal", value };
  }
  return fail(`unsupported literal ${JSON.stringify(value)} at ${path}`);
}

/**
 * The atoms of `base` that are also allowed by `constraint`, as JSON Schema's
 * `then` and `else` narrow a property.
 * @param {Atom[]} base
 * @param {Atom[]} constraint
 * @param {string} path
 * @returns {Atom[]}
 */
function intersect(base, constraint, path) {
  /** @type {Atom[]} */
  const out = [];
  for (const a of expand(base)) {
    for (const c of constraint) {
      const met = meet(a, c);
      if (met === undefined) continue;
      if (met === null) fail(`cannot narrow ${render([a])} by ${render([c])} at ${path}`);
      out.push(met);
    }
  }
  if (out.length === 0) fail(`a branch leaves no value at ${path}`);
  return out;
}

/**
 * The common part of two atoms: an atom, `undefined` when they are disjoint,
 * or `null` when this generator cannot tell.
 * @param {Atom} a
 * @param {Atom} c
 * @returns {Atom | undefined | null}
 */
function meet(a, c) {
  const primitive = (/** @type {Atom} */ x) =>
    x.kind === "literal" ? (x.value === null ? "null" : typeof x.value) : x.kind;
  if (a.kind === "ref" || c.kind === "ref" || a.kind === "array" || c.kind === "array" || a.kind === "named" || c.kind === "named") {
    return null;
  }
  if (primitive(a) !== primitive(c)) return undefined;
  if (a.kind === "literal" && c.kind === "literal") return a.value === c.value ? a : undefined;
  return a.kind === "literal" ? a : c;
}

/**
 * The atoms of `base` without the literal `value`.
 * @param {Atom[]} base
 * @param {string | boolean | null} value
 * @param {string} path
 * @returns {Atom[]}
 */
function subtract(base, value, path) {
  return expand(base).flatMap((/** @type {Atom} */ a) => {
    /** @type {Atom[]} */
    const none = [];
    if (a.kind === "literal") return a.value === value ? none : [a];
    if (a.kind === "boolean" && typeof value === "boolean") return [/** @type {Atom} */ ({ kind: "literal", value: !value })];
    if (a.kind === "null" && value === null) return none;
    if (a.kind === "null" || (a.kind === "boolean" && typeof value !== "boolean")) return [a];
    return fail(`cannot remove ${JSON.stringify(value)} from ${render([a])} at ${path}`);
  });
}

/** Resolves `$defs` references to TypeScript names. */
let resolve = (/** @type {string} */ name) => typeName(name);

/** The definitions of the schema being generated. */
/** @type {Record<string, Schema>} */
let definitions = {};

/**
 * Replaces references to definitions that are not objects (such as
 * `dimension`) by their atoms, so that a branch can narrow them.
 * @param {Atom[]} list
 * @returns {Atom[]}
 */
function expand(list) {
  return list.flatMap((a) => {
    if (a.kind !== "ref") return [a];
    const def = definitions[a.name];
    if (!def || def.type === "object") return [a];
    return expand(atoms(def, `#/$defs/${a.name}`));
  });
}

/**
 * TypeScript source for a union of atoms.
 * @param {Atom[]} list
 * @returns {string}
 */
function render(list) {
  /** @type {string[]} */
  const parts = [];
  for (const a of list) {
    let text;
    switch (a.kind) {
      case "string":
      case "boolean":
      case "null":
        text = a.kind;
        break;
      case "literal":
        text = JSON.stringify(a.value);
        break;
      case "ref":
        text = resolve(a.name);
        break;
      case "named":
        text = a.name;
        break;
      case "array": {
        const items = render(a.items);
        text = a.items.length > 1 ? `(${items})[]` : `${items}[]`;
        break;
      }
    }
    if (!parts.includes(text)) parts.push(text);
  }
  return parts.join(" | ");
}

/** A doc comment from a schema's description and its unexpressed constraints. */
function doc(/** @type {Schema} */ schema, /** @type {string} */ indent) {
  const lines = [];
  if (typeof schema.description === "string") lines.push(schema.description);
  if (schema.pattern !== undefined) lines.push(`Strings match \`${schema.pattern}\`.`);
  if (schema.minLength !== undefined) lines.push(`Strings have at least ${schema.minLength} character${schema.minLength === 1 ? "" : "s"}.`);
  if (schema.minItems !== undefined) lines.push(`Has at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}.`);
  if (schema.uniqueItems === true) lines.push("Items are unique.");
  if (lines.length === 0) return "";
  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`;
  return `${indent}/**\n${lines.map((l) => `${indent} * ${l}\n`).join("")}${indent} */\n`;
}

/**
 * The members of an object definition, as `[name, atoms, optional, schema]`.
 * @param {Schema} schema
 * @param {string} path
 * @param {Map<string, Atom[]>} overrides
 */
function members(schema, path, overrides) {
  if (schema.additionalProperties !== false) fail(`objects must set additionalProperties: false at ${path}`);
  const required = new Set(schema.required ?? []);
  for (const name of required) {
    if (!(name in schema.properties)) fail(`required member "${name}" is not a property at ${path}`);
  }
  return Object.entries(schema.properties).map(([name, property]) => {
    const where = `${path}/properties/${name}`;
    const override = overrides.get(where);
    const list = override ?? atoms(property, where);
    return /** @type {[string, Atom[], boolean, Schema]} */ ([name, list, !required.has(name), property]);
  });
}

/** TypeScript source for object members. */
function renderMembers(/** @type {[string, Atom[], boolean, Schema][]} */ list, /** @type {string} */ indent) {
  return list
    .map(([name, types, optional, property]) => {
      const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
      return `${doc(property, indent)}${indent}${key}${optional ? "?" : ""}: ${render(types)};\n`;
    })
    .join("");
}

/**
 * The declaration of one definition (or of the root).
 * @param {string} name
 * @param {Schema} schema
 * @param {string} path
 * @param {Map<string, Atom[]>} overrides
 */
function declaration(name, schema, path, overrides) {
  checkKeywords(schema, path);
  const header = doc(schema, "");
  if (schema.type !== "object") {
    for (const key of ["properties", "required", "additionalProperties", "if", "then", "else"]) {
      if (key in schema) fail(`"${key}" outside an object at ${path}`);
    }
    return `${header}export type ${name} = ${render(atoms(schema, path))};\n`;
  }
  const list = members(schema, path, overrides);
  if (!("if" in schema)) {
    if ("then" in schema || "else" in schema) fail(`then or else without if at ${path}`);
    return `${header}export interface ${name} {\n${renderMembers(list, "  ")}}\n`;
  }
  // `if` names one member with a `const`; `then` and `else` narrow members.
  const condition = schema.if;
  const tested = Object.keys(condition.properties ?? {});
  if (Object.keys(condition).length !== 1 || tested.length !== 1) {
    fail(`if must test exactly one property at ${path}/if`);
  }
  const key = /** @type {string} */ (tested[0]);
  const test = condition.properties[key];
  if (Object.keys(test).length !== 1 || !("const" in test)) fail(`if must test a const at ${path}/if`);
  const value = literal(test.const, `${path}/if`);
  if (value.kind !== "literal") fail(`if must test a literal at ${path}/if`);
  const variants = [
    { branch: schema.then, narrow: (/** @type {Atom[]} */ base) => intersect(base, [value], `${path}/if`) },
    { branch: schema.else, narrow: (/** @type {Atom[]} */ base) => subtract(base, value.value, `${path}/else`) },
  ].map(({ branch, narrow }, i) => {
    const where = `${path}/${i === 0 ? "then" : "else"}`;
    if (!branch || Object.keys(branch).length !== 1 || !branch.properties) fail(`expected only properties at ${where}`);
    const narrowed = list.map(([member, types, optional, property]) => {
      let next = member === key ? narrow(types) : types;
      if (member in branch.properties) {
        next = intersect(next, atoms(branch.properties[member], `${where}/properties/${member}`), where);
      }
      return /** @type {[string, Atom[], boolean, Schema]} */ ([member, next, optional, property]);
    });
    for (const member of Object.keys(branch.properties)) {
      if (!list.some(([m]) => m === member)) fail(`unknown member "${member}" at ${where}`);
    }
    return `  | {\n${renderMembers(narrowed, "      ")}    }\n`;
  });
  return `${header}export type ${name} =\n${variants.join("")};\n`.replace(/\n;\n$/, ";\n");
}

/**
 * Generates the declarations.
 * @param {Schema} schema the JSON tree schema
 * @param {{ codes: { code: string, severity: string }[] }} diagnostics
 * @returns {string}
 */
export function generate(schema, diagnostics) {
  checkKeywords(schema, "#");
  const defs = /** @type {Record<string, Schema>} */ (schema.$defs ?? fail("the schema has no $defs"));
  const names = new Map(Object.keys(defs).map((d) => [d, typeName(d)]));
  for (const [def, name] of names) {
    if (name === ROOT) fail(`definition "${def}" would be named like the root`);
    if ([...names].some(([other, n]) => other !== def && n === name)) fail(`two definitions are named ${name}`);
  }
  resolve = (name) => names.get(name) ?? fail(`$ref to unknown definition "${name}"`);
  definitions = defs;

  // A diagnostic's code is any code of spec/diagnostics.json. The schema
  // only says it is a name; check that every code is one.
  const codePath = "#/$defs/diagnostic/properties/code";
  const codeSchema = defs.diagnostic?.properties?.code;
  if (codeSchema?.$ref !== "#/$defs/name") fail(`expected ${codePath} to be a $ref to name`);
  const namePattern = new RegExp(defs.name?.pattern ?? fail("the name definition has no pattern"));
  const severities = defs.diagnostic?.properties?.severity?.enum ?? fail("the diagnostic severity has no enum");
  const codes = diagnostics.codes.map((c) => c.code);
  if (codes.length === 0) fail("spec/diagnostics.json lists no codes");
  for (const { code, severity } of diagnostics.codes) {
    if (!namePattern.test(code)) fail(`diagnostic code "${code}" is not a name`);
    if (!severities.includes(severity)) fail(`diagnostic code "${code}" has severity "${severity}", not in the schema`);
  }
  if (new Set(codes).size !== codes.length) fail("spec/diagnostics.json lists a code twice");
  const overrides = new Map([[codePath, /** @type {Atom[]} */ ([{ kind: "named", name: "DiagnosticCode" }])]]);

  const nodes = Object.entries(defs)
    .filter(([, def]) => def.type === "object" && def.properties?.type?.const !== undefined)
    .map(([def]) => /** @type {string} */ (names.get(def)));

  let out = `// Generated by scripts/generate-types.mjs from spec/tree.schema.json and
// spec/diagnostics.json. Do not edit: change the spec and run \`npm run generate\`.

`;
  out += declaration(ROOT, schema, "#", overrides);
  for (const [def, defSchema] of Object.entries(defs)) {
    out += `\n${declaration(/** @type {string} */ (names.get(def)), defSchema, `#/$defs/${def}`, overrides)}`;
  }
  out += `\n/** Every node: every definition whose \`type\` member is a constant. */\nexport type Node =\n${nodes.map((n) => `  | ${n}\n`).join("")};\n`.replace(/\n;\n$/, ";\n");
  out += `\n/** The \`type\` of every node. */\nexport type NodeType = Node["type"];\n`;
  out += `\n/** Every diagnostic code of spec/diagnostics.json, in its order. */\nexport type DiagnosticCode =\n${codes.map((c) => `  | ${JSON.stringify(c)}\n`).join("")};\n`.replace(/\n;\n$/, ";\n");
  return out;
}

/** The declarations for the spec files in this repository. */
export function generateFromSpec() {
  return generate(
    JSON.parse(readFileSync(SCHEMA, "utf8")),
    JSON.parse(readFileSync(DIAGNOSTICS, "utf8")),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = generateFromSpec();
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(OUTPUT, "utf8");
    } catch {
      // A missing file differs.
    }
    if (current !== text) {
      process.stderr.write("src/tree.ts is out of date with the spec: run `npm run generate`.\n");
      process.exitCode = 1;
    }
  } else {
    writeFileSync(OUTPUT, text);
  }
}
