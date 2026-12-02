// The types the schema describes and the types the shipped declarations
// declare, each reduced to the same comparable shape, for test/types.test.ts
// and test/schema-mutations.test.ts.
//
// This reader of the schema is written separately from
// scripts/generate-types.mjs, so that the two do not share a blind spot. It
// is total in the same sense: every schema object is read as a kind of
// position with its own list of keywords, and anything it does not
// understand (an unknown keyword, a known keyword in a position that does not
// list it, an unhandled combination, a node whose `type` is not a const)
// throws. The declarations are read from the syntax of dist/tree.d.ts, and an
// unknown construct there throws too.

import ts from "typescript";

type Schema = { [keyword: string]: unknown };

/** A comparable shape: every node with its variants, every object, every alias. */
export interface Shape {
  /** Node `type` -> the signatures of its variants, sorted. */
  nodes: Record<string, string[]>;
  /** Object type name -> its signature. */
  objects: Record<string, string>;
  /** Alias name -> its sorted value tokens. */
  aliases: Record<string, string>;
}

const DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DOC_ANYWHERE = ["title", "description", "$comment"];
const DOC_STRINGS = ["pattern", "minLength", "maxLength"];
const DOC_ARRAYS = ["minItems", "maxItems", "uniqueItems"];

class Unsupported extends Error {}

function stop(message: string): never {
  throw new Unsupported(`schema reader: ${message}`);
}

function isPlainObject(x: unknown): x is Schema {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function child(pointer: string, token: string | number): string {
  return `${pointer}/${String(token).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

/** `field-declaration` -> `FieldDeclaration`. */
function pascal(name: string): string {
  return name.replace(/(^|-)([a-z0-9])/g, (_, _dash: string, letter: string) => letter.toUpperCase());
}

function sorted(tokens: Iterable<string>): string {
  return [...new Set(tokens)].sort().join(" | ");
}

function lit(value: unknown, pointer: string): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return `lit:${JSON.stringify(value)}`;
  return stop(`a literal must be a string, a boolean or null at ${pointer}`);
}

/** Fails unless every key of `s` is in `allowed`. */
function keysWithin(s: Schema, allowed: readonly string[], pointer: string): void {
  const extra = Object.keys(s).filter((k) => !allowed.includes(k));
  if (extra.length > 0) stop(`${extra.join(", ")} not understood at ${pointer}`);
}

/** Checks documentation keyword values; they carry no type. */
function docValues(s: Schema, pointer: string): void {
  for (const k of DOC_ANYWHERE) if (k in s && typeof s[k] !== "string") stop(`${k} must be a string at ${pointer}`);
  if ("pattern" in s) {
    if (typeof s["pattern"] !== "string") stop(`pattern must be a string at ${pointer}`);
    try {
      new RegExp(s["pattern"], "u");
    } catch {
      stop(`pattern does not compile at ${pointer}`);
    }
  }
  for (const k of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (k in s && !(typeof s[k] === "number" && Number.isInteger(s[k]) && (s[k] as number) >= 0)) {
      stop(`${k} must be a non-negative integer at ${pointer}`);
    }
  }
  if ("uniqueItems" in s && s["uniqueItems"] !== true) stop(`only uniqueItems true is understood at ${pointer}`);
}

interface Member {
  optional: boolean;
  tokens: Set<string>;
}

/** Reads the schema and the codes into a shape. */
export function schemaShape(schema: unknown, diagnostics: unknown): Shape {
  const codes = readCodes(diagnostics);
  if (!isPlainObject(schema)) stop("the schema is not an object");
  keysWithin(schema, ["$schema", "type", "additionalProperties", "required", "properties", "$defs", ...DOC_ANYWHERE], "#");
  if (schema["$schema"] !== DIALECT) stop("the schema must declare draft 2020-12");
  const defs = schema["$defs"];
  if (!isPlainObject(defs) || Object.keys(defs).length === 0) stop("$defs must be a non-empty object");

  const kindOf = (name: string): "node" | "object" | "alias" => {
    const def = defs[name];
    if (!isPlainObject(def)) return stop(`$defs/${name} is not an object`);
    if (def["type"] !== "object") return "alias";
    const props = def["properties"];
    return isPlainObject(props) && "type" in props ? "node" : "object";
  };

  const reference = (target: unknown, pointer: string): string => {
    const m = typeof target === "string" ? /^#\/\$defs\/([^/~]+)$/.exec(target) : null;
    if (!m || !(m[1] as string in defs)) return stop(`dangling or unsupported $ref at ${pointer}`);
    const name = m[1] as string;
    const kind = kindOf(name);
    if (kind === "node") return `node:${nodeType(name)}`;
    return `${kind}:${pascal(name)}`;
  };

  const nodeType = (name: string): string => {
    const def = defs[name] as Schema;
    const discriminant = (def["properties"] as Schema)["type"];
    const pointer = `#/$defs/${name}/properties/type`;
    if (!isPlainObject(discriminant) || Object.keys(discriminant).length !== 1 || typeof discriminant["const"] !== "string") {
      return stop(`a node's type must be exactly a string const at ${pointer}`);
    }
    return discriminant["const"];
  };

  /**
   * The tokens of a value position. An item or a `oneOf` branch (`inner`)
   * takes no documentation keywords: nothing would show them.
   */
  const valueTokens = (s: unknown, pointer: string, inner = false): Set<string> => {
    if (!isPlainObject(s)) return stop(`expected a schema object at ${pointer}`);
    const anywhere = inner ? [] : DOC_ANYWHERE;
    const present = ["$ref", "oneOf", "const", "enum", "type"].filter((k) => k in s);
    if (present.length !== 1) return stop(`expected one of $ref, oneOf, const, enum, type at ${pointer}`);
    switch (present[0]) {
      case "$ref":
        keysWithin(s, ["$ref"], pointer);
        return new Set([reference(s["$ref"], pointer)]);
      case "oneOf": {
        keysWithin(s, ["oneOf", ...anywhere], pointer);
        docValues(s, pointer);
        const branches = s["oneOf"];
        if (!Array.isArray(branches) || branches.length === 0) return stop(`oneOf must be a non-empty array at ${pointer}`);
        return new Set(branches.flatMap((b, i) => [...valueTokens(b, child(child(pointer, "oneOf"), i), true)]));
      }
      case "const":
        keysWithin(s, ["const", ...anywhere], pointer);
        docValues(s, pointer);
        return new Set([lit(s["const"], pointer)]);
      case "enum": {
        keysWithin(s, ["enum", ...anywhere], pointer);
        docValues(s, pointer);
        const values = s["enum"];
        if (!Array.isArray(values) || values.length === 0) return stop(`enum must be a non-empty array at ${pointer}`);
        const tokens = values.map((v) => lit(v, pointer));
        if (new Set(tokens).size !== tokens.length) return stop(`enum repeats a value at ${pointer}`);
        return new Set(tokens);
      }
      default: {
        const type = s["type"];
        const names = typeof type === "string" ? [type] : Array.isArray(type) ? type : [];
        const pairWithNull =
          names.length === 2 && names.includes("null") && names.some((n) => n === "string" || n === "boolean");
        const single = names.length === 1 && ["string", "boolean", "null", "array"].includes(names[0] as string);
        if (!pairWithNull && !single) return stop(`type ${JSON.stringify(type)} not understood at ${pointer}`);
        const allowed = ["type", ...anywhere];
        if (names.includes("string") && !inner) allowed.push(...DOC_STRINGS);
        if (names[0] === "array") allowed.push("items", ...(inner ? [] : DOC_ARRAYS));
        keysWithin(s, allowed, pointer);
        docValues(s, pointer);
        if (names[0] === "array") {
          if (!("items" in s)) return stop(`array without items at ${pointer}`);
          return new Set([`array<${sorted(valueTokens(s["items"], child(pointer, "items"), true))}>`]);
        }
        return new Set(
          names.flatMap((n) => (n === "string" ? ["string"] : n === "null" ? ["null"] : ["lit:true", "lit:false"])),
        );
      }
    }
  };

  /** The members of an object position. */
  const objectMembers = (s: Schema, pointer: string, name: string): Map<string, Member> => {
    if (s["type"] !== "object" || s["additionalProperties"] !== false) {
      return stop(`an object needs "type": "object" and "additionalProperties": false at ${pointer}`);
    }
    docValues(s, pointer);
    const props = s["properties"];
    if (!isPlainObject(props) || Object.keys(props).length === 0) return stop(`properties must be non-empty at ${pointer}`);
    const required = s["required"] ?? [];
    if (!Array.isArray(required) || !required.every((r) => typeof r === "string" && r in props)) {
      return stop(`required must list properties at ${pointer}`);
    }
    if (new Set(required).size !== required.length) return stop(`required repeats a name at ${pointer}`);
    const members = new Map<string, Member>();
    for (const [member, property] of Object.entries(props)) {
      const where = child(child(pointer, "properties"), member);
      let tokens = valueTokens(property, where);
      // A diagnostic's code is a code of spec/diagnostics.json.
      if (name === "diagnostic" && member === "code") {
        if (!isPlainObject(property) || property["$ref"] !== "#/$defs/name") stop(`the diagnostic code must be a name at ${where}`);
        tokens = new Set(["alias:DiagnosticCode"]);
      }
      members.set(member, { optional: !required.includes(member), tokens });
    }
    return members;
  };

  const signature = (members: Map<string, Member>): string =>
    JSON.stringify([...members].sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, { optional, tokens }]) => [m, optional, sorted(tokens)]));

  // Codes are names, as the schema's diagnostic code says.
  const nameDef = defs["name"];
  if (!isPlainObject(nameDef) || typeof nameDef["pattern"] !== "string") stop("the name definition needs a pattern");
  const namePattern = new RegExp(nameDef["pattern"], "u");
  for (const c of codes) if (!namePattern.test(c)) stop(`diagnostic code ${c} is not a name`);

  // Aliases first: conditional nodes narrow through them.
  const aliases: Record<string, string> = {};
  const aliasTokens = new Map<string, Set<string>>();
  for (const name of Object.keys(defs)) {
    if (kindOf(name) !== "alias") continue;
    const tokens = valueTokens(defs[name], `#/$defs/${name}`);
    aliasTokens.set(pascal(name), tokens);
    aliases[pascal(name)] = sorted(tokens);
  }
  aliases["DiagnosticCode"] = sorted(codes.map((c) => lit(c, "spec/diagnostics.json")));

  const expanded = (tokens: Set<string>, pointer: string, depth = 0): Set<string> => {
    if (depth > 20) stop(`aliases refer to each other at ${pointer}`);
    return new Set(
      [...tokens].flatMap((t) => {
        if (!t.startsWith("alias:")) return [t];
        const inner = aliasTokens.get(t.slice("alias:".length));
        return inner === undefined ? stop(`unknown alias at ${pointer}`) : [...expanded(inner, pointer, depth + 1)];
      }),
    );
  };
  const narrow = (base: Set<string>, by: Set<string>, pointer: string): Set<string> => {
    const out = new Set<string>();
    const matched = new Set<string>();
    for (const b of expanded(base, pointer)) {
      if (/^(node|object|array)/.test(b)) stop(`cannot narrow ${b} at ${pointer}`);
      for (const c of by) {
        const kept = b === c ? b : b === "string" && c.startsWith('lit:"') ? c : c === "string" && b.startsWith('lit:"') ? b : null;
        if (kept !== null) {
          out.add(kept);
          matched.add(c);
        }
      }
    }
    // Narrowing by something the member can never be is not understood.
    for (const c of by) if (!matched.has(c)) stop(`${c} is not a value of the narrowed member at ${pointer}`);
    return out;
  };
  const without = (base: Set<string>, token: string, pointer: string): Set<string> => {
    const out = new Set<string>();
    for (const b of expanded(base, pointer)) {
      if (b === token) continue;
      if (b === "string" && token.startsWith('lit:"')) stop(`cannot remove a string from string at ${pointer}`);
      if (/^(node|object|array)/.test(b)) stop(`cannot narrow ${b} at ${pointer}`);
      out.add(b);
    }
    if (out.size === 0) stop(`a branch leaves nothing at ${pointer}`);
    return out;
  };

  const nodes: Record<string, string[]> = {};
  const objects: Record<string, string> = {};
  for (const name of Object.keys(defs)) {
    const kind = kindOf(name);
    if (kind === "alias") continue;
    const def = defs[name] as Schema;
    const pointer = `#/$defs/${name}`;
    keysWithin(def, ["type", "additionalProperties", "required", "properties", "if", "then", "else", ...DOC_ANYWHERE], pointer);
    const members = objectMembers(def, pointer, name);
    if (kind === "object") {
      if ("if" in def || "then" in def || "else" in def) stop(`conditions are only understood on nodes at ${pointer}`);
      objects[pascal(name)] = signature(members);
      continue;
    }
    const type = nodeType(name);
    if (type in nodes) stop(`two nodes have type ${type}`);
    if (members.get("type")?.optional !== false || members.get("range")?.optional !== false) {
      stop(`a node needs required type and range at ${pointer}`);
    }
    const conditions = ["if", "then", "else"].filter((k) => k in def);
    if (conditions.length === 0) {
      nodes[type] = [signature(members)];
      continue;
    }
    if (conditions.length !== 3) stop(`if, then and else go together at ${pointer}`);
    const condition = def["if"];
    if (!isPlainObject(condition)) return stop(`if must be an object at ${pointer}`);
    keysWithin(condition, ["properties"], child(pointer, "if"));
    const tested = isPlainObject(condition["properties"]) ? Object.entries(condition["properties"]) : [];
    if (tested.length !== 1) return stop(`if must test one property at ${pointer}`);
    const [testedName, test] = tested[0] as [string, unknown];
    if (!members.has(testedName) || !isPlainObject(test) || Object.keys(test).join() !== "const") {
      return stop(`if must test a member with exactly a const at ${pointer}`);
    }
    const testedToken = lit(test["const"], child(pointer, "if"));
    const variants: string[] = [];
    for (const branchName of ["then", "else"]) {
      const branch = def[branchName];
      const where = child(pointer, branchName);
      if (!isPlainObject(branch)) return stop(`${branchName} must be an object at ${where}`);
      keysWithin(branch, ["properties"], where);
      const narrowed = isPlainObject(branch["properties"]) ? Object.entries(branch["properties"]) : [];
      if (narrowed.length === 0) return stop(`${branchName} must narrow a member at ${where}`);
      const variant = new Map([...members].map(([m, v]) => [m, { ...v }]));
      const testedMember = variant.get(testedName) as Member;
      testedMember.tokens =
        branchName === "then"
          ? narrow(testedMember.tokens, new Set([testedToken]), where)
          : without(testedMember.tokens, testedToken, where);
      for (const [member, constraint] of narrowed) {
        const at = child(child(where, "properties"), member);
        const target = variant.get(member);
        if (target === undefined || member === testedName || !isPlainObject(constraint)) return stop(`cannot narrow ${member} at ${at}`);
        const keys = Object.keys(constraint);
        if (keys.length !== 1 || !["type", "const", "enum"].includes(keys[0] as string)) {
          return stop(`a branch narrows with exactly one of type, const, enum at ${at}`);
        }
        let by: Set<string>;
        if ("type" in constraint) {
          const t = constraint["type"];
          const names = typeof t === "string" ? [t] : Array.isArray(t) ? t : [];
          const ok =
            (names.length === 1 && ["string", "boolean", "null"].includes(names[0] as string)) ||
            (names.length === 2 && names.includes("null") && names.some((n) => n === "string" || n === "boolean"));
          if (!ok) return stop(`type ${JSON.stringify(t)} not understood at ${at}`);
          by = new Set(names.flatMap((n) => (n === "string" ? ["string"] : n === "null" ? ["null"] : ["lit:true", "lit:false"])));
        } else if ("const" in constraint) {
          by = new Set([lit(constraint["const"], at)]);
        } else {
          const values = constraint["enum"];
          if (!Array.isArray(values) || values.length === 0) return stop(`enum must be non-empty at ${at}`);
          if (new Set(values.map((v) => JSON.stringify(v))).size !== values.length) return stop(`enum repeats a value at ${at}`);
          by = new Set(values.map((v) => lit(v, at)));
        }
        target.tokens = narrow(target.tokens, by, at);
      }
      variants.push(signature(variant));
    }
    nodes[type] = variants.sort();
  }
  if (Object.keys(nodes).length === 0) stop("no nodes");

  const rootMembers = objectMembers(schema, "#", "#");
  objects["Typemark"] = signature(rootMembers);
  aliases["Node"] = sorted(Object.keys(nodes).map((t) => `node:${t}`));
  for (const name of Object.keys(nodes)) nodes[name]?.sort();
  return { nodes, objects, aliases };
}

/** The codes of spec/diagnostics.json, which must have exactly the expected shape. */
function readCodes(diagnostics: unknown): string[] {
  if (!isPlainObject(diagnostics) || Object.keys(diagnostics).join() !== "codes") stop("diagnostics.json must be { codes }");
  const list = diagnostics["codes"];
  if (!Array.isArray(list) || list.length === 0) return stop("diagnostics.json lists no codes");
  const codes = list.map((entry, i) => {
    if (!isPlainObject(entry) || Object.keys(entry).sort().join() !== "code,message,parameters,severity") {
      return stop(`diagnostics.json code ${i} must have exactly code, severity, message, parameters`);
    }
    const { code, severity, message, parameters } = entry;
    if (typeof code !== "string" || !/^[a-z][a-z0-9-]*$/.test(code)) return stop(`code ${i} is not a name`);
    if (severity !== "error" && severity !== "warning") return stop(`code ${i} has an unknown severity`);
    if (typeof message !== "string" || message === "") return stop(`code ${i} has no message`);
    if (!Array.isArray(parameters) || !parameters.every((p) => typeof p === "string")) return stop(`code ${i} has bad parameters`);
    return code;
  });
  if (new Set(codes).size !== codes.length) stop("diagnostics.json repeats a code");
  return codes;
}

/** Whether an error is this reader refusing the schema. */
export function isUnsupported(error: unknown): boolean {
  return error instanceof Unsupported;
}

/** Reads declarations (the text of dist/tree.d.ts) into a shape. */
export function declarationShape(text: string): Shape {
  const file = ts.createSourceFile("tree.d.ts", text, ts.ScriptTarget.ES2022, true);
  const fail = (node: ts.Node, what: string): never => {
    throw new Error(`declaration reader: ${what}: ${node.getText(file).slice(0, 80)}`);
  };
  const interfaces = new Map<string, ts.InterfaceDeclaration>();
  const aliases = new Map<string, ts.TypeAliasDeclaration>();
  for (const statement of file.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      if (statement.heritageClauses || statement.typeParameters) fail(statement, "unsupported interface");
      interfaces.set(statement.name.text, statement);
    } else if (ts.isTypeAliasDeclaration(statement)) {
      if (statement.typeParameters) fail(statement, "unsupported alias");
      aliases.set(statement.name.text, statement);
    } else {
      fail(statement, "unsupported statement");
    }
  }
  const members = (list: ts.NodeArray<ts.TypeElement>): Map<string, ts.PropertySignature> => {
    const out = new Map<string, ts.PropertySignature>();
    for (const m of list) {
      if (!ts.isPropertySignature(m) || !m.type || !(ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) {
        fail(m, "unsupported member");
      }
      const p = m as ts.PropertySignature;
      if (p.modifiers?.length) fail(p, "unsupported modifier");
      out.set((p.name as ts.Identifier | ts.StringLiteral).text, p);
    }
    return out;
  };
  const discriminant = (list: ts.NodeArray<ts.TypeElement>): string | null => {
    const type = members(list).get("type")?.type;
    if (type && ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return type.literal.text;
    return null;
  };
  /** The node `type` an alias stands for, when it is a union of node variants. */
  const variantsOf = (alias: ts.TypeAliasDeclaration): ts.TypeLiteralNode[] | null => {
    const t = alias.type;
    if (!ts.isUnionTypeNode(t) || !t.types.every(ts.isTypeLiteralNode)) return null;
    return t.types as unknown as ts.TypeLiteralNode[];
  };
  const referenceToken = (name: string, node: ts.Node): string => {
    const i = interfaces.get(name);
    if (i) {
      const d = discriminant(i.members);
      return d === null ? `object:${name}` : `node:${d}`;
    }
    const a = aliases.get(name);
    if (!a) return fail(node, `unknown type ${name}`);
    const variants = variantsOf(a);
    if (variants) {
      const d = discriminant(variants[0]?.members as ts.NodeArray<ts.TypeElement>);
      return d === null ? fail(node, "variants without a type") : `node:${d}`;
    }
    return `alias:${name}`;
  };
  const tokens = (t: ts.TypeNode): Set<string> => {
    if (ts.isUnionTypeNode(t)) return new Set(t.types.flatMap((u) => [...tokens(u)]));
    if (ts.isParenthesizedTypeNode(t)) return tokens(t.type);
    if (t.kind === ts.SyntaxKind.StringKeyword) return new Set(["string"]);
    if (t.kind === ts.SyntaxKind.BooleanKeyword) return new Set(["lit:true", "lit:false"]);
    if (ts.isLiteralTypeNode(t)) {
      if (ts.isStringLiteral(t.literal)) return new Set([`lit:${JSON.stringify(t.literal.text)}`]);
      if (t.literal.kind === ts.SyntaxKind.TrueKeyword) return new Set(["lit:true"]);
      if (t.literal.kind === ts.SyntaxKind.FalseKeyword) return new Set(["lit:false"]);
      if (t.literal.kind === ts.SyntaxKind.NullKeyword) return new Set(["null"]);
    }
    if (ts.isArrayTypeNode(t)) return new Set([`array<${sorted(tokens(t.elementType))}>`]);
    if (ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && !t.typeArguments) return new Set([referenceToken(t.typeName.text, t)]);
    return fail(t, "unsupported type");
  };
  const signature = (list: ts.NodeArray<ts.TypeElement>): string =>
    JSON.stringify(
      [...members(list)]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([m, p]) => [m, p.questionToken !== undefined, sorted(tokens(p.type as ts.TypeNode))]),
    );

  const shape: Shape = { nodes: {}, objects: {}, aliases: {} };
  const addNode = (type: string, variants: string[], node: ts.Node) => {
    if (type in shape.nodes) fail(node, `two declarations for node ${type}`);
    shape.nodes[type] = variants.sort();
  };
  for (const [name, i] of interfaces) {
    const d = discriminant(i.members);
    if (d === null) shape.objects[name] = signature(i.members);
    else addNode(d, [signature(i.members)], i);
  }
  for (const [name, a] of aliases) {
    const variants = variantsOf(a);
    if (variants) {
      const types = new Set(variants.map((v) => discriminant(v.members)));
      const [d] = [...types];
      if (types.size !== 1 || d === null || d === undefined) fail(a, "variants must share one type");
      addNode(d as string, variants.map((v) => signature(v.members)), a);
      continue;
    }
    if (name === "NodeType") {
      // `Node["type"]`; test/consumer-types.ts checks what it resolves to.
      const t = a.type;
      if (!(ts.isIndexedAccessTypeNode(t) && t.getText(file) === 'Node["type"]')) fail(a, "NodeType must be Node[\"type\"]");
      continue;
    }
    shape.aliases[name] = sorted(tokens(a.type));
  }
  return shape;
}
