// @ts-check
// Generates src/tree.ts, the TypeScript declarations of the JSON output, from
// spec/tree.schema.json and spec/diagnostics.json.
//
//   node scripts/generate-types.mjs          writes src/tree.ts
//   node scripts/generate-types.mjs --check  fails if src/tree.ts differs
//
// The generator is total over the shapes it accepts. Every schema object is
// read as one kind of position, and each kind lists exactly the keywords it
// may hold (see POSITIONS below). A keyword is either translated into the
// type, or is one of the documentation keywords (DOC_KEYWORDS), which
// TypeScript cannot express and which go into the member's doc comment.
// Anything else stops the generator with an error that names the JSON
// pointer: an unknown keyword, a known keyword at a position that does not
// list it, a combination it does not handle, a node definition whose `type`
// member is not a `const`, and an unexpected member or shape in
// spec/diagnostics.json. test/schema-mutations.test.ts checks this by
// mutating every position of the schema with every keyword.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCHEMA = new URL("../../../spec/tree.schema.json", import.meta.url);
const DIAGNOSTICS = new URL("../../../spec/diagnostics.json", import.meta.url);
const OUTPUT = new URL("../src/tree.ts", import.meta.url);

/** The name of the root type: the whole JSON output. */
const ROOT = "Typemark";
/** The dialect the schema must declare. */
const DIALECT = "https://json-schema.org/draft/2020-12/schema";

/**
 * Keywords that carry no type and go into the doc comment of the member or
 * definition that holds them: annotations anywhere a value or definition is
 * described, string constraints only where the value can be a string, and
 * array constraints only where it is an array.
 */
export const ANNOTATIONS = ["title", "description", "$comment"];
export const STRING_CONSTRAINTS = ["pattern", "minLength", "maxLength"];
export const ARRAY_CONSTRAINTS = ["minItems", "maxItems", "uniqueItems"];
export const DOC_KEYWORDS = [...ANNOTATIONS, ...STRING_CONSTRAINTS, ...ARRAY_CONSTRAINTS];

/**
 * The kinds of position and the keywords each may hold. A value position
 * holds exactly one of `$ref` (alone), `oneOf`, `const`, `enum` or `type`,
 * with the documentation keywords that suit it; an item or a `oneOf` branch
 * holds no documentation keywords, since no doc comment would show them.
 */
export const POSITIONS = {
  root: ["$schema", "type", "additionalProperties", "required", "properties", "$defs", ...ANNOTATIONS],
  object: ["type", "additionalProperties", "required", "properties", "if", "then", "else", ...ANNOTATIONS],
  ref: ["$ref"],
  oneOf: ["oneOf", ...ANNOTATIONS],
  const: ["const", ...ANNOTATIONS],
  enum: ["enum", ...ANNOTATIONS],
  type: ["type", "items", ...ANNOTATIONS, ...STRING_CONSTRAINTS, ...ARRAY_CONSTRAINTS],
  if: ["properties"],
  "if property": ["const"],
  "then or else": ["properties"],
  "then or else property": ["type", "const", "enum"],
};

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

/** A JSON pointer with one more reference token. */
function at(/** @type {string} */ pointer, /** @type {string | number} */ token) {
  return `${pointer}/${String(token).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

/** `text-value` -> `TextValue`. */
export function typeName(/** @type {string} */ defName) {
  return defName
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** @returns {value is Schema} */
function isObject(/** @type {unknown} */ value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fails unless `schema` is an object holding only `allowed` keywords. */
function only(/** @type {unknown} */ schema, /** @type {string} */ pointer, /** @type {string} */ kind, /** @type {readonly string[]} */ allowed) {
  if (!isObject(schema)) fail(`expected a schema object at ${pointer}`);
  for (const key of Object.keys(schema)) {
    if (!allowed.includes(key)) fail(`"${key}" is not allowed in a ${kind} position at ${at(pointer, key)}`);
  }
  return schema;
}

/** Checks the values of the documentation keywords a schema holds. */
function checkDocs(/** @type {Schema} */ schema, /** @type {string} */ pointer) {
  for (const key of ANNOTATIONS) {
    if (key in schema && typeof schema[key] !== "string") fail(`expected a string at ${at(pointer, key)}`);
  }
  if ("pattern" in schema) {
    if (typeof schema.pattern !== "string") fail(`expected a string at ${at(pointer, "pattern")}`);
    try {
      new RegExp(schema.pattern, "u");
    } catch {
      fail(`invalid pattern at ${at(pointer, "pattern")}`);
    }
  }
  for (const key of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (key in schema && !(Number.isInteger(schema[key]) && schema[key] >= 0)) {
      fail(`expected a non-negative integer at ${at(pointer, key)}`);
    }
  }
  if ("uniqueItems" in schema && schema.uniqueItems !== true) fail(`only "uniqueItems": true is supported at ${at(pointer, "uniqueItems")}`);
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {Atom}
 */
function literal(value, pointer) {
  if (typeof value === "string" || typeof value === "boolean" || value === null) return { kind: "literal", value };
  return fail(`unsupported literal ${JSON.stringify(value)} at ${pointer}`);
}

/** The literals of an `enum`: a non-empty list without duplicates. */
function enumLiterals(/** @type {unknown} */ values, /** @type {string} */ pointer) {
  if (!Array.isArray(values) || values.length === 0) fail(`expected a non-empty array at ${pointer}`);
  if (new Set(values.map((v) => JSON.stringify(v))).size !== values.length) fail(`duplicate values at ${pointer}`);
  return values.map((v, i) => literal(v, at(pointer, i)));
}

/**
 * The types a `type` keyword lists: one of `string`, `boolean`, `null`,
 * `array`, or a pair of `string` or `boolean` with `null`.
 * @param {unknown} type
 * @param {string} pointer
 * @param {boolean} arrays whether `array` is allowed here
 * @returns {string[]}
 */
function typeList(type, pointer, arrays) {
  const single = ["string", "boolean", "null", ...(arrays ? ["array"] : [])];
  if (typeof type === "string") {
    if (!single.includes(type)) fail(`unsupported type ${JSON.stringify(type)} at ${pointer}`);
    return [type];
  }
  if (
    Array.isArray(type) &&
    type.length === 2 &&
    type.includes("null") &&
    type.some((t) => t === "string" || t === "boolean")
  ) {
    return /** @type {string[]} */ (type);
  }
  return fail(`unsupported type ${JSON.stringify(type)} at ${pointer}: a type name or a pair of "string" or "boolean" with "null"`);
}

/** The atom of a primitive type name. */
function primitive(/** @type {string} */ type) {
  return /** @type {Atom} */ ({ kind: type });
}

/** The value kinds; a value position holds exactly one. */
const VALUE_KINDS = ["$ref", "oneOf", "const", "enum", "type"];

/**
 * The atoms of a value position: a property, an item, a `oneOf` branch, or a
 * definition that is not an object. Documentation keywords are allowed only
 * where a doc comment can hold them: on a property or a definition, not on an
 * item or a `oneOf` branch (`nested`).
 * @param {unknown} schema
 * @param {string} pointer
 * @param {boolean} [nested]
 * @returns {Atom[]}
 */
function value(schema, pointer, nested = false) {
  /** @param {string[]} keywords */
  const docs = (keywords) => (nested ? [] : keywords);
  if (!isObject(schema)) fail(`expected a schema object at ${pointer}`);
  const kinds = VALUE_KINDS.filter((k) => k in schema);
  if (kinds.length !== 1) {
    fail(`expected exactly one of ${VALUE_KINDS.join(", ")} at ${pointer}, found ${kinds.join(", ") || "none"}`);
  }
  const kind = /** @type {string} */ (kinds[0]);
  if (kind === "$ref") {
    only(schema, pointer, "$ref", POSITIONS.ref);
    return [ref(schema.$ref, at(pointer, "$ref"))];
  }
  if (kind === "oneOf") {
    only(schema, pointer, "oneOf", ["oneOf", ...docs(ANNOTATIONS)]);
    checkDocs(schema, pointer);
    if (!Array.isArray(schema.oneOf) || schema.oneOf.length === 0) fail(`expected a non-empty array at ${at(pointer, "oneOf")}`);
    return schema.oneOf.flatMap((/** @type {unknown} */ branch, /** @type {number} */ i) => value(branch, at(at(pointer, "oneOf"), i), true));
  }
  if (kind === "const") {
    only(schema, pointer, "const", ["const", ...docs(ANNOTATIONS)]);
    checkDocs(schema, pointer);
    return [literal(schema.const, at(pointer, "const"))];
  }
  if (kind === "enum") {
    only(schema, pointer, "enum", ["enum", ...docs(ANNOTATIONS)]);
    checkDocs(schema, pointer);
    return enumLiterals(schema.enum, at(pointer, "enum"));
  }
  const types = typeList(schema.type, at(pointer, "type"), true);
  const allowed = ["type", ...docs(ANNOTATIONS)];
  if (types.includes("string")) allowed.push(...docs(STRING_CONSTRAINTS));
  if (types[0] === "array") allowed.push("items", ...docs(ARRAY_CONSTRAINTS));
  only(schema, pointer, `type ${JSON.stringify(schema.type)}`, allowed);
  checkDocs(schema, pointer);
  if (types[0] === "array") {
    if (!("items" in schema)) fail(`an array needs items at ${pointer}`);
    return [{ kind: "array", items: value(schema.items, at(pointer, "items"), true) }];
  }
  return types.map(primitive);
}

/**
 * The atom of a `$ref` to a definition.
 * @param {unknown} target
 * @param {string} pointer
 * @returns {Atom}
 */
function ref(target, pointer) {
  const match = typeof target === "string" ? /^#\/\$defs\/([a-z][a-z0-9-]*)$/.exec(target) : null;
  if (!match) fail(`unsupported $ref ${JSON.stringify(target)} at ${pointer}`);
  const name = /** @type {string} */ (match[1]);
  if (!(name in definitions)) fail(`$ref to unknown definition "${name}" at ${pointer}`);
  return { kind: "ref", name };
}

/**
 * The atoms of `base` that are also allowed by `constraint`, as JSON Schema's
 * `then` and `else` narrow a property.
 * @param {Atom[]} base
 * @param {Atom[]} constraint
 * @param {string} pointer
 * @returns {Atom[]}
 */
function intersect(base, constraint, pointer) {
  /** @type {Atom[]} */
  const out = [];
  const used = new Set();
  for (const a of expand(base)) {
    for (const c of constraint) {
      const met = meet(a, c);
      if (met === undefined) continue;
      if (met === null) fail(`cannot narrow ${render([a])} by ${render([c])} at ${pointer}`);
      out.push(met);
      used.add(c);
    }
  }
  // A constraint that allows what the member can never be is a mistake, not
  // a narrowing: refuse it rather than generate the same type.
  for (const c of constraint) {
    if (!used.has(c)) fail(`${render([c])} is not a value of the member it narrows at ${pointer}`);
  }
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
  const kindOf = (/** @type {Atom} */ x) => (x.kind === "literal" ? (x.value === null ? "null" : typeof x.value) : x.kind);
  if (["ref", "array", "named"].includes(a.kind) || ["ref", "array", "named"].includes(c.kind)) return null;
  if (kindOf(a) !== kindOf(c)) return undefined;
  if (a.kind === "literal" && c.kind === "literal") return a.value === c.value ? a : undefined;
  return a.kind === "literal" ? a : c;
}

/**
 * The atoms of `base` without the literal `value`.
 * @param {Atom[]} base
 * @param {string | boolean | null} value
 * @param {string} pointer
 * @returns {Atom[]}
 */
function subtract(base, value, pointer) {
  const out = expand(base).flatMap((/** @type {Atom} */ a) => {
    /** @type {Atom[]} */
    const none = [];
    if (a.kind === "literal") return a.value === value ? none : [a];
    if (a.kind === "boolean" && typeof value === "boolean") return [/** @type {Atom} */ ({ kind: "literal", value: !value })];
    if (a.kind === "null" && value === null) return none;
    if (a.kind === "null" || (a.kind === "boolean" && typeof value !== "boolean")) return [a];
    return fail(`cannot remove ${JSON.stringify(value)} from ${render([a])} at ${pointer}`);
  });
  if (out.length === 0) fail(`a branch leaves no value at ${pointer}`);
  return out;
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
    return expand(value(def, at("#/$defs", a.name)));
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

/** A doc comment from a schema's documentation keywords, in a fixed order. */
function doc(/** @type {Schema} */ schema, /** @type {string} */ indent) {
  const plural = (/** @type {number} */ n, /** @type {string} */ word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = [];
  if (typeof schema.title === "string") lines.push(schema.title);
  if (typeof schema.description === "string") lines.push(schema.description);
  if (typeof schema.$comment === "string") lines.push(schema.$comment);
  if (schema.pattern !== undefined) lines.push(`Strings match \`${schema.pattern}\`.`);
  if (schema.minLength !== undefined) lines.push(`Strings have at least ${plural(schema.minLength, "character")}.`);
  if (schema.maxLength !== undefined) lines.push(`Strings have at most ${plural(schema.maxLength, "character")}.`);
  if (schema.minItems !== undefined) lines.push(`Has at least ${plural(schema.minItems, "item")}.`);
  if (schema.maxItems !== undefined) lines.push(`Has at most ${plural(schema.maxItems, "item")}.`);
  if (schema.uniqueItems === true) lines.push("Items are unique.");
  const safe = lines.map((l) => l.replaceAll("*/", "*\\/"));
  if (safe.length === 0) return "";
  if (safe.length === 1) return `${indent}/** ${safe[0]} */\n`;
  return `${indent}/**\n${safe.map((l) => `${indent} * ${l}\n`).join("")}${indent} */\n`;
}

/**
 * The members of an object definition (or of the root), as
 * `[name, atoms, optional, schema]`.
 * @param {Schema} schema
 * @param {string} pointer
 * @param {Map<string, Atom[]>} overrides
 */
function members(schema, pointer, overrides) {
  if (schema.type !== "object") fail(`expected "type": "object" at ${at(pointer, "type")}`);
  if (schema.additionalProperties !== false) fail(`objects must set "additionalProperties": false at ${pointer}`);
  checkDocs(schema, pointer);
  if (!isObject(schema.properties) || Object.keys(schema.properties).length === 0) {
    fail(`expected non-empty properties at ${at(pointer, "properties")}`);
  }
  const required = schema.required ?? [];
  if (!Array.isArray(required) || required.some((r) => typeof r !== "string") || new Set(required).size !== required.length) {
    fail(`expected an array of distinct names at ${at(pointer, "required")}`);
  }
  for (const name of required) {
    if (!(name in schema.properties)) fail(`required member "${name}" is not a property at ${at(pointer, "required")}`);
  }
  return Object.entries(schema.properties).map(([name, property]) => {
    const where = at(at(pointer, "properties"), name);
    const list = value(property, where);
    const override = overrides.get(where);
    return /** @type {[string, Atom[], boolean, Schema]} */ ([name, override ?? list, !required.includes(name), property]);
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
 * @param {string} pointer
 * @param {Map<string, Atom[]>} overrides
 * @param {boolean} root
 */
function declaration(name, schema, pointer, overrides, root) {
  if (!isObject(schema)) fail(`expected a schema object at ${pointer}`);
  const header = doc(schema, "");
  if (!root && schema.type !== "object") {
    return `${header}export type ${name} = ${render(value(schema, pointer))};\n`;
  }
  only(schema, pointer, root ? "root" : "object", root ? POSITIONS.root : POSITIONS.object);
  const list = members(schema, pointer, overrides);
  const conditional = ["if", "then", "else"].filter((k) => k in schema);
  if (conditional.length === 0) return `${header}export interface ${name} {\n${renderMembers(list, "  ")}}\n`;
  if (conditional.length !== 3) fail(`"if", "then" and "else" go together at ${pointer}`);

  // `if` tests one member with a `const`; `then` and `else` narrow others.
  const ifPointer = at(pointer, "if");
  const condition = only(schema.if, ifPointer, "if", POSITIONS.if);
  const tested = isObject(condition.properties) ? Object.keys(condition.properties) : [];
  if (tested.length !== 1) fail(`"if" must test exactly one property at ${at(ifPointer, "properties")}`);
  const key = /** @type {string} */ (tested[0]);
  if (!list.some(([m]) => m === key)) fail(`"if" tests unknown member "${key}" at ${at(ifPointer, "properties")}`);
  const testPointer = at(at(ifPointer, "properties"), key);
  const test = only(condition.properties[key], testPointer, "if property", POSITIONS["if property"]);
  if (!("const" in test)) fail(`"if" must test a const at ${testPointer}`);
  const tested_value = literal(test.const, at(testPointer, "const"));
  if (tested_value.kind !== "literal") fail(`"if" must test a literal at ${testPointer}`);
  const variants = /** @type {const} */ (["then", "else"]).map((branchName) => {
    const branchPointer = at(pointer, branchName);
    const branch = only(schema[branchName], branchPointer, "then or else", POSITIONS["then or else"]);
    if (!isObject(branch.properties) || Object.keys(branch.properties).length === 0) {
      fail(`expected non-empty properties at ${at(branchPointer, "properties")}`);
    }
    /** @type {Map<string, Atom[]>} */
    const narrowing = new Map();
    for (const [member, constraint] of Object.entries(branch.properties)) {
      const where = at(at(branchPointer, "properties"), member);
      if (!list.some(([m]) => m === member)) fail(`unknown member "${member}" at ${where}`);
      if (member === key) fail(`a branch must not narrow the tested member at ${where}`);
      const narrow = only(constraint, where, "then or else property", POSITIONS["then or else property"]);
      const kinds = ["type", "const", "enum"].filter((k) => k in narrow);
      if (kinds.length !== 1) fail(`expected exactly one of type, const, enum at ${where}`);
      const atoms =
        "type" in narrow
          ? typeList(narrow.type, at(where, "type"), false).map(primitive)
          : "const" in narrow
            ? [literal(narrow.const, at(where, "const"))]
            : enumLiterals(narrow.enum, at(where, "enum"));
      narrowing.set(member, atoms);
    }
    const narrowed = list.map(([member, types, optional, property]) => {
      let next = types;
      if (member === key) {
        next =
          branchName === "then"
            ? intersect(types, [tested_value], testPointer)
            : subtract(types, tested_value.value, branchPointer);
      }
      const constraint = narrowing.get(member);
      if (constraint) next = intersect(next, constraint, at(at(branchPointer, "properties"), member));
      return /** @type {[string, Atom[], boolean, Schema]} */ ([member, next, optional, property]);
    });
    return `  | {\n${renderMembers(narrowed, "      ")}    }\n`;
  });
  return `${header}export type ${name} =\n${variants.join("")}`.replace(/\n$/, ";\n");
}

/**
 * Checks spec/diagnostics.json: `{ "codes": [...] }`, each code with exactly
 * `code`, `severity`, `message` and `parameters`.
 * @param {unknown} diagnostics
 * @returns {{ code: string, severity: string }[]}
 */
function diagnosticCodes(diagnostics) {
  if (!isObject(diagnostics)) fail("spec/diagnostics.json is not an object");
  for (const key of Object.keys(diagnostics)) {
    if (key !== "codes") fail(`unexpected member "${key}" in spec/diagnostics.json`);
  }
  if (!Array.isArray(diagnostics.codes) || diagnostics.codes.length === 0) fail("spec/diagnostics.json lists no codes");
  return diagnostics.codes.map((/** @type {unknown} */ entry, /** @type {number} */ i) => {
    const pointer = `spec/diagnostics.json#/codes/${i}`;
    if (!isObject(entry)) fail(`expected an object at ${pointer}`);
    const keys = Object.keys(entry).sort().join(",");
    if (keys !== "code,message,parameters,severity") fail(`expected exactly code, severity, message, parameters at ${pointer}`);
    if (typeof entry.code !== "string" || typeof entry.severity !== "string") fail(`expected string code and severity at ${pointer}`);
    if (typeof entry.message !== "string" || entry.message === "") fail(`expected a message at ${pointer}`);
    if (!Array.isArray(entry.parameters) || entry.parameters.some((p) => typeof p !== "string")) {
      fail(`expected an array of parameter names at ${pointer}`);
    }
    return { code: entry.code, severity: entry.severity };
  });
}

/**
 * Generates the declarations.
 * @param {Schema} schema the JSON tree schema
 * @param {unknown} diagnostics spec/diagnostics.json
 * @returns {string}
 */
export function generate(schema, diagnostics) {
  only(schema, "#", "root", POSITIONS.root);
  if (schema.$schema !== DIALECT) fail(`expected "$schema": "${DIALECT}" at #/$schema`);
  if (!isObject(schema.$defs) || Object.keys(schema.$defs).length === 0) fail("expected non-empty $defs at #/$defs");
  const defs = /** @type {Record<string, Schema>} */ (schema.$defs);
  const names = new Map(Object.keys(defs).map((d) => [d, typeName(d)]));
  for (const [def, name] of names) {
    if (!/^[a-z][a-z0-9-]*$/.test(def)) fail(`definition name "${def}" is not a lowercase name at ${at("#/$defs", def)}`);
    if (name === ROOT) fail(`definition "${def}" would be named like the root`);
    if ([...names].some(([other, n]) => other !== def && n === name)) fail(`two definitions are named ${name}`);
  }
  resolve = (name) => names.get(name) ?? fail(`$ref to unknown definition "${name}"`);
  definitions = defs;

  // A diagnostic's code is any code of spec/diagnostics.json. The schema
  // only says it is a name; check that every code is one.
  const codePointer = "#/$defs/diagnostic/properties/code";
  if (defs.diagnostic?.properties?.code?.$ref !== "#/$defs/name") fail(`expected ${codePointer} to be a $ref to name`);
  const namePattern = new RegExp(defs.name?.pattern ?? fail("the name definition has no pattern"), "u");
  const severities = defs.diagnostic.properties.severity?.enum ?? fail("the diagnostic severity has no enum");
  const entries = diagnosticCodes(diagnostics);
  const codes = entries.map((c) => c.code);
  for (const { code, severity } of entries) {
    if (!namePattern.test(code)) fail(`diagnostic code "${code}" is not a name`);
    if (!severities.includes(severity)) fail(`diagnostic code "${code}" has severity "${severity}", not in the schema`);
  }
  if (new Set(codes).size !== codes.length) fail("spec/diagnostics.json lists a code twice");
  const overrides = new Map([[codePointer, /** @type {Atom[]} */ ([{ kind: "named", name: "DiagnosticCode" }])]]);

  // Nodes: object definitions with a `type` member, which must be a string
  // `const`; every node has a required `type` and `range`.
  /** @type {string[]} */
  const nodes = [];
  const nodeTypes = new Set();
  for (const [def, defSchema] of Object.entries(defs)) {
    if (!isObject(defSchema) || defSchema.type !== "object" || !isObject(defSchema.properties) || !("type" in defSchema.properties)) {
      continue;
    }
    const pointer = at(at(at("#/$defs", def), "properties"), "type");
    const discriminant = defSchema.properties.type;
    if (!isObject(discriminant) || Object.keys(discriminant).join() !== "const" || typeof discriminant.const !== "string") {
      fail(`a node's type member must be exactly a string const at ${pointer}`);
    }
    if (nodeTypes.has(discriminant.const)) fail(`two nodes have the type "${discriminant.const}" at ${pointer}`);
    nodeTypes.add(discriminant.const);
    const required = Array.isArray(defSchema.required) ? defSchema.required : [];
    if (!required.includes("type") || !required.includes("range") || !("range" in defSchema.properties)) {
      fail(`a node must have required type and range members at ${at("#/$defs", def)}`);
    }
    nodes.push(/** @type {string} */ (names.get(def)));
  }
  if (nodes.length === 0) fail("the schema defines no nodes");

  let out = `// Generated by scripts/generate-types.mjs from spec/tree.schema.json and
// spec/diagnostics.json. Do not edit: change the spec and run \`npm run generate\`.

`;
  out += declaration(ROOT, schema, "#", overrides, true);
  for (const [def, defSchema] of Object.entries(defs)) {
    out += `\n${declaration(/** @type {string} */ (names.get(def)), defSchema, at("#/$defs", def), overrides, false)}`;
  }
  out += `\n/** Every node: every definition whose \`type\` member is a constant. */\nexport type Node =\n${nodes.map((n) => `  | ${n}\n`).join("")}`.replace(/\n$/, ";\n");
  out += `\n/** The \`type\` of every node. */\nexport type NodeType = Node["type"];\n`;
  out += `\n/** Every diagnostic code of spec/diagnostics.json, in its order. */\nexport type DiagnosticCode =\n${codes.map((c) => `  | ${JSON.stringify(c)}\n`).join("")}`.replace(/\n$/, ";\n");
  return out;
}

/** The declarations for the spec files in this repository. */
export function generateFromSpec() {
  return generate(JSON.parse(readFileSync(SCHEMA, "utf8")), JSON.parse(readFileSync(DIAGNOSTICS, "utf8")));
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
