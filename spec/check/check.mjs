// Checks the Typemark specification files and conformance fixtures for
// internal consistency. Run from the repository root:
//
//   npm ci --prefix spec/check && npm run check --prefix spec/check
//
// It fails when:
// - spec/grammar.abnf does not parse, references an undefined rule, or
//   disagrees with an example in spec/grammar-tests.json;
// - spec/diagnostics.json or spec/rules.json is malformed or inconsistent;
// - a rule lacks a valid or an invalid fixture (a definition lacks a valid one);
// - an index entry points to a missing file, a fixture is not indexed, or an
//   index option is unknown;
// - a diagnostic code appears in no fixture, or the file-system option of a
//   fixture disagrees with its REF-4 diagnostics;
// - an expected JSON file does not validate against spec/tree.schema.json, is
//   not in canonical serialization, or breaks a range invariant;
// - a diagnostic code is not in spec/diagnostics.json, or its severity or
//   message does not match;
// - a fixture's HTML file is missing although the fixture is valid, present
//   although it is invalid, or differs from the HTML mapping of its tree.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { parseGrammar, matches } from "./abnf.mjs";
import { renderHtml } from "./html.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const SPEC = path.join(ROOT, "spec");
const CONF = path.join(ROOT, "tests", "conformance");

const failures = [];
const fail = (where, msg) => failures.push(`${where}: ${msg}`);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const rel = (p) => path.relative(ROOT, p);

// ---------------------------------------------------------------- grammar
const grammarFile = path.join(SPEC, "grammar.abnf");
const grammar = parseGrammar(fs.readFileSync(grammarFile, "utf8"));
for (const e of grammar.errors) fail(rel(grammarFile), e);
let grammarExamples = 0;
if (grammar.errors.length === 0) {
  const gt = readJson(path.join(SPEC, "grammar-tests.json"));
  for (const t of gt.tests) {
    if (!grammar.rules.has(t.rule.toLowerCase())) {
      fail("spec/grammar-tests.json", `no production '${t.rule}'`);
      continue;
    }
    for (const s of t.match) {
      grammarExamples++;
      if (!matches(grammar, t.rule, s)) fail("spec/grammar-tests.json", `${t.rule} should match ${JSON.stringify(s)}`);
    }
    for (const s of t.reject) {
      grammarExamples++;
      if (matches(grammar, t.rule, s)) fail("spec/grammar-tests.json", `${t.rule} should reject ${JSON.stringify(s)}`);
    }
  }
}

// ---------------------------------------------------------------- diagnostics and rules
const diagFile = "spec/diagnostics.json";
const codes = new Map();
for (const c of readJson(path.join(SPEC, "diagnostics.json")).codes) {
  if (!/^[a-z][a-z0-9-]*$/.test(c.code)) fail(diagFile, `bad code '${c.code}'`);
  if (codes.has(c.code)) fail(diagFile, `duplicate code '${c.code}'`);
  if (!["error", "warning"].includes(c.severity)) fail(diagFile, `${c.code}: bad severity`);
  if (typeof c.message !== "string" || c.message === "") fail(diagFile, `${c.code}: empty message`);
  const placeholders = [...c.message.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]);
  if (JSON.stringify(placeholders) !== JSON.stringify(c.parameters)) fail(diagFile, `${c.code}: parameters do not match message placeholders`);
  codes.set(c.code, c);
}

const specText = fs.readFileSync(path.join(SPEC, "typemark.md"), "utf8");
const decisionIds = new Set();
const STATUSES = ["provisional", "decided"];
const RULINGS = ["keep", "restrict", "change", "remove"];
for (const m of specText.matchAll(/^\| (P\d+|L\d+|C\d+|I\d+|X\d+|DEP-\d+|UND-\d+) \|(.*)\|$/gm)) {
  const cells = m[2].split("|").map((c) => c.trim());
  if (decisionIds.has(m[1])) fail("spec/typemark.md", `decision ${m[1]} appears twice`);
  decisionIds.add(m[1]);
  if (cells.length !== 5) fail("spec/typemark.md", `decision ${m[1]} must have 6 cells`);
  if (!RULINGS.includes(cells[1])) fail("spec/typemark.md", `decision ${m[1]}: ruling must be one of ${RULINGS.join(", ")}`);
  if (!STATUSES.includes(cells[cells.length - 1])) fail("spec/typemark.md", `decision ${m[1]}: status must be one of ${STATUSES.join(", ")}`);
}
if (decisionIds.size === 0) fail("spec/typemark.md", "no decisions table found");

const rulesFile = "spec/rules.json";
const rules = readJson(path.join(SPEC, "rules.json")).rules;
const ruleIds = new Set();
const citedDecisions = new Set();
const codeUse = new Map();
for (const r of rules) {
  if (!/^[A-Z]+-\d+$/.test(r.id)) fail(rulesFile, `bad rule id '${r.id}'`);
  if (ruleIds.has(r.id)) fail(rulesFile, `duplicate rule id '${r.id}'`);
  ruleIds.add(r.id);
  if (!["rule", "definition"].includes(r.kind)) fail(rulesFile, `${r.id}: kind must be 'rule' or 'definition'`);
  if (r.kind === "rule" && r.codes.length === 0) fail(rulesFile, `${r.id}: a rule must name at least one diagnostic code`);
  if (r.kind === "definition" && r.codes.length !== 0) fail(rulesFile, `${r.id}: a definition has no diagnostic codes`);
  for (const c of r.codes) {
    if (!codes.has(c)) fail(rulesFile, `${r.id}: unknown diagnostic code '${c}'`);
    codeUse.set(c, (codeUse.get(c) || 0) + 1);
  }
  for (const d of r.decisions) {
    if (!decisionIds.has(d)) fail(rulesFile, `${r.id}: cites decision '${d}' that is not in the decisions table`);
    citedDecisions.add(d);
  }
  if (!new RegExp(`^#{2,4} ${r.id}\\. `, "m").test(specText)) fail("spec/typemark.md", `no heading for rule ${r.id}`);
}
// The code table of spec section 16 must agree with diagnostics.json and rules.json.
const tableCodes = new Set();
for (const m of specText.matchAll(/^\| `([a-z][a-z0-9-]*)` \| (error|warning) \| ([A-Z0-9, -]+) \| .* \|$/gm)) {
  const [, code, severity, ruleList] = m;
  tableCodes.add(code);
  const c = codes.get(code);
  if (!c) {
    fail("spec/typemark.md", `code table lists unknown code '${code}'`);
    continue;
  }
  if (c.severity !== severity) fail("spec/typemark.md", `code table gives ${code} severity ${severity}, diagnostics.json ${c.severity}`);
  const listed = ruleList.split(",").map((x) => x.trim()).sort().join(", ");
  const owners = rules.filter((r) => r.codes.includes(code)).map((r) => r.id).sort().join(", ");
  if (listed !== owners) fail("spec/typemark.md", `code table gives ${code} rules ${listed}, rules.json ${owners}`);
}
for (const c of codes.keys()) {
  if (!tableCodes.has(c)) fail("spec/typemark.md", `code '${c}' is missing from the code table`);
  if (!codeUse.has(c)) fail(diagFile, `code '${c}' is not used by any rule`);
  if (!specText.includes("`" + c + "`")) fail("spec/typemark.md", `code '${c}' is not mentioned`);
}
for (const d of decisionIds) if (!citedDecisions.has(d)) fail("spec/typemark.md", `decision ${d} is not cited by any rule`);

// ---------------------------------------------------------------- schema
const ajv = new Ajv2020({ allErrors: false, strict: true, strictTypes: false });
const validateTree = ajv.compile(readJson(path.join(SPEC, "tree.schema.json")));

// Key order: type, range, then the node's fields in schema order.
const schema = readJson(path.join(SPEC, "tree.schema.json"));
const keyOrder = new Map();
for (const def of Object.values(schema.$defs)) {
  const t = def.properties && def.properties.type && def.properties.type.const;
  if (t) keyOrder.set(t, Object.keys(def.properties));
}

// ---------------------------------------------------------------- fixtures
const index = readJson(path.join(CONF, "index.json"));
const FIX = path.join(CONF, index.root);
const indexed = new Set();
for (const id of Object.keys(index.rules)) if (!ruleIds.has(id)) fail("tests/conformance/index.json", `unknown rule '${id}'`);

function sourceText(bytes) {
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)) return Buffer.alloc(0);
  let b = bytes;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  return Buffer.from(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(b).replace(/\0/g, "�"), "utf8");
}

const loaded = new Map();
function loadFixture(name) {
  if (loaded.has(name)) return loaded.get(name);
  const where = `fixture ${name}`;
  const tmd = path.join(FIX, name + ".tmd");
  const jsonFile = path.join(FIX, name + ".json");
  const htmlFile = path.join(FIX, name + ".html");
  let info = null;
  if (!fs.existsSync(tmd)) fail(where, `missing ${rel(tmd)}`);
  else if (!fs.existsSync(jsonFile)) fail(where, `missing ${rel(jsonFile)}`);
  else {
    const src = sourceText(fs.readFileSync(tmd));
    const text = fs.readFileSync(jsonFile, "utf8");
    let result = null;
    try {
      result = JSON.parse(text);
    } catch (e) {
      fail(where, `invalid JSON: ${e.message}`);
    }
    if (result) {
      if (JSON.stringify(result, null, 2) + "\n" !== text) fail(where, "JSON is not in canonical serialization");
      if (!validateTree(result)) {
        for (const e of validateTree.errors.slice(0, 5)) fail(where, `schema: ${e.instancePath} ${e.message}`);
      } else {
        checkTree(where, result, src);
      }
      const errors = result.diagnostics.filter((d) => d.severity === "error");
      const hasHtml = fs.existsSync(htmlFile);
      if (errors.length === 0 && !hasHtml) fail(where, "valid fixture has no .html file");
      if (errors.length > 0 && hasHtml) fail(where, "invalid fixture has a .html file");
      if (errors.length === 0 && hasHtml && validateTree(result)) {
        let expected;
        try {
          expected = renderHtml(result);
        } catch (e) {
          fail(where, `HTML mapping failed: ${e.message}`);
        }
        if (expected !== undefined && expected !== fs.readFileSync(htmlFile, "utf8")) fail(where, "HTML differs from the HTML mapping of the tree");
      }
      info = { result, src, codes: new Set(result.diagnostics.map((d) => d.code)) };
    }
  }
  loaded.set(name, info);
  return info;
}

function checkTree(where, result, src) {
  const len = src.length;
  const num = (r) => [Number(r.start), Number(r.end)];
  const okRange = (r, what) => {
    const [s, e] = num(r);
    if (s > e || e > len) fail(where, `${what}: range ${s}-${e} outside source of ${len} bytes`);
    return [s, e];
  };
  // member order outside typed nodes
  const keysAre = (obj, keys, what) => {
    if (JSON.stringify(Object.keys(obj)) !== JSON.stringify(keys)) fail(where, `${what}: members must be ${keys.join(", ")} in that order`);
  };
  keysAre(result, ["document", "diagnostics"], "output");
  const rangeOrder = (v) => {
    if (Array.isArray(v)) v.forEach(rangeOrder);
    else if (v && typeof v === "object") {
      if ("start" in v && "end" in v && Object.keys(v).length === 2) keysAre(v, ["start", "end"], "range");
      Object.values(v).forEach(rangeOrder);
    }
  };
  rangeOrder(result);
  // diagnostics
  let prev = null;
  for (const d of result.diagnostics) {
    keysAre(d, Object.keys(schema.$defs.diagnostic.properties), `diagnostic ${d.code}`);
    const spec = codes.get(d.code);
    if (!spec) {
      fail(where, `unknown diagnostic code '${d.code}'`);
      continue;
    }
    if (d.severity !== spec.severity) fail(where, `${d.code}: severity must be ${spec.severity}`);
    const re = new RegExp("^" + spec.message.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\\?\{[a-z]+\\?\}/g, "[a-z][a-z0-9-]*") + "$");
    if (!re.test(d.message)) fail(where, `${d.code}: message does not match ${JSON.stringify(spec.message)}`);
    const [s, e] = okRange(d.range, d.code);
    d.related.forEach((r) => okRange(r, d.code + " related"));
    if (prev) {
      const order = prev.s - s || prev.e - e || (prev.code < d.code ? -1 : prev.code > d.code ? 1 : 0) || (prev.message <= d.message ? -1 : 1);
      if (order > 0) fail(where, `diagnostics out of order at ${d.code}`);
    }
    prev = { s, e, code: d.code, message: d.message };
  }
  // tree
  const doc = result.document;
  const [ds, de] = num(doc.range);
  if (ds !== 0 || de !== len) fail(where, `document range must be 0-${len}`);
  const visit = (n, outer, pathStr) => {
    const order = keyOrder.get(n.type);
    if (order && JSON.stringify(Object.keys(n)) !== JSON.stringify(order)) fail(where, `${pathStr}: keys must be in order ${order.join(", ")}`);
    const [s, e] = okRange(n.range, pathStr);
    if (outer && (s < outer[0] || e > outer[1])) fail(where, `${pathStr}: range ${s}-${e} is not inside its parent ${outer[0]}-${outer[1]}`);
    if (n.type === "text") {
      const slice = src.subarray(s, e).toString("utf8");
      if (!/[\\&]/.test(slice) && slice !== n.value) fail(where, `${pathStr}: text value ${JSON.stringify(n.value)} does not match source ${JSON.stringify(slice)}`);
    }
    const ordered = (list, label) => {
      let last = null;
      list.forEach((c, i) => {
        visit(c, [s, e], `${pathStr}.${label}[${i}]`);
        const [cs, ce] = num(c.range);
        if (last && cs < last[1]) fail(where, `${pathStr}.${label}[${i}]: overlaps or precedes its previous sibling`);
        if (last && last.type === "text" && c.type === "text") fail(where, `${pathStr}.${label}[${i}]: adjacent text nodes must be merged`);
        last = [cs, ce];
        last.type = c.type;
      });
    };
    if (n.heading) visit(n.heading, [s, e], `${pathStr}.heading`);
    if (Array.isArray(n.properties)) ordered(n.properties, "properties");
    if (Array.isArray(n.fields)) n.fields.forEach((f, i) => visit(f, [s, e], `${pathStr}.fields[${i}]`));
    if (n.value && typeof n.value === "object") visit(n.value, [s, e], `${pathStr}.value`);
    if (n.type === "schema") ordered(n.fields, "fields");
    if (Array.isArray(n.children)) ordered(n.children, "children");
  };
  visit(doc, null, "document");
}

// Construct predicates for definitions (spec 18.2): a fixture indexed under a
// definition must contain the definition's construct.
function nodesOf(result) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (typeof v.type === "string" && v.range) out.push(v);
      Object.values(v).forEach(walk);
    }
  };
  walk(result.document);
  return out;
}
const sliceOf = (f, n) => f.src.subarray(Number(n.range.start), Number(n.range.end)).toString("utf8");
const hasNode = (f, pred) => nodesOf(f.result).some((n) => pred(n));
const CONSTRUCTS = {
  "carriage-return": (f) => f.src.includes(0x0d),
  tab: (f) => f.src.includes(0x09),
  "thematic-break": (f) => hasNode(f, (n) => n.type === "thematic-break"),
  "atx-heading": (f) => hasNode(f, (n) => n.type === "heading" && sliceOf(f, n).startsWith("#")),
  "setext-heading": (f) => hasNode(f, (n) => n.type === "heading" && !sliceOf(f, n).startsWith("#")),
  "indented-code-block": (f) => hasNode(f, (n) => n.type === "code-block" && !/^(```|~~~)/.test(sliceOf(f, n))),
  "fenced-code-block": (f) => hasNode(f, (n) => n.type === "code-block" && /^(```|~~~)/.test(sliceOf(f, n))),
  definition: (f) => hasNode(f, (n) => n.type === "definition"),
  paragraph: (f) => hasNode(f, (n) => n.type === "paragraph"),
  "block-quote": (f) => hasNode(f, (n) => n.type === "block-quote"),
  list: (f) => hasNode(f, (n) => n.type === "list"),
  "code-span": (f) => hasNode(f, (n) => n.type === "code"),
  "italic-or-bold": (f) => hasNode(f, (n) => n.type === "italic" || n.type === "bold"),
  underline: (f) => hasNode(f, (n) => n.type === "underline"),
  link: (f) => hasNode(f, (n) => n.type === "link"),
  image: (f) => hasNode(f, (n) => n.type === "image"),
  "line-break": (f) => hasNode(f, (n) => n.type === "soft-break" || n.type === "hard-break"),
  "escape-or-reference": (f) => hasNode(f, (n) => n.type === "text" && /[\\&]/.test(sliceOf(f, n)) && sliceOf(f, n) !== n.value),
};
for (const r of rules) {
  if (r.kind === "definition" && !CONSTRUCTS[r.construct]) fail(rulesFile, `${r.id}: unknown construct '${r.construct}'`);
  if (r.kind === "rule" && r.construct !== null) fail(rulesFile, `${r.id}: a rule has construct null`);
}

let validCount = 0;
let invalidCount = 0;
for (const r of rules) {
  const entry = index.rules[r.id];
  const where = `tests/conformance/index.json ${r.id}`;
  if (!entry) {
    fail(where, "rule has no index entry");
    continue;
  }
  // Every ID, rule or definition, needs at least one valid and one invalid fixture.
  if (entry.valid.length === 0) fail(where, "no valid fixture");
  if (entry.invalid.length === 0) fail(where, "no invalid fixture");
  const construct = r.kind === "definition" ? CONSTRUCTS[r.construct] : null;
  for (const name of entry.valid) {
    indexed.add(name);
    const f = loadFixture(name);
    if (f && f.result.diagnostics.length > 0) fail(where, `valid fixture ${name} has diagnostics`);
    if (f && construct && !construct(f)) fail(where, `valid fixture ${name} does not contain the construct '${r.construct}'`);
  }
  const errorCodes = r.codes.filter((c) => codes.has(c) && codes.get(c).severity === "error");
  let errorSeen = false;
  for (const name of entry.invalid) {
    indexed.add(name);
    const f = loadFixture(name);
    if (!f) continue;
    if (r.kind === "rule") {
      if (!r.codes.some((c) => f.codes.has(c))) fail(where, `invalid fixture ${name} has no diagnostic of this rule (${r.codes.join(", ")})`);
      if (f.result.diagnostics.some((d) => d.severity === "error" && errorCodes.includes(d.code))) errorSeen = true;
    } else {
      if (!f.result.diagnostics.some((d) => d.severity === "error")) fail(where, `invalid fixture ${name} has no error`);
      if (construct && !construct(f)) fail(where, `invalid fixture ${name} does not contain the construct '${r.construct}'`);
    }
  }
  if (errorCodes.length > 0 && entry.invalid.length > 0 && !errorSeen) fail(where, "no invalid fixture has an error of this rule");
}
for (const f of fs.readdirSync(FIX)) {
  const m = /^(.*)\.(tmd|json|html)$/.exec(f);
  if (!m) continue;
  if (!indexed.has(m[1])) fail("tests/conformance", `${f} is not referenced by index.json`);
}
// options and file-system consistency
const options = index.options || {};
for (const [name, opt] of Object.entries(options)) {
  const where = `tests/conformance/index.json options ${name}`;
  if (!indexed.has(name)) fail(where, "option for a fixture that is not indexed");
  for (const [k, v] of Object.entries(opt)) {
    if (k !== "fileSystem" || typeof v !== "boolean") fail(where, `unknown option ${k}=${JSON.stringify(v)}`);
  }
}
const usedCodes = new Set();
for (const [name, info] of loaded) {
  if (!info) continue;
  if (info.result.diagnostics.length === 0) validCount++;
  else invalidCount++;
  for (const c of info.codes) usedCodes.add(c);
  const noFs = options[name] && options[name].fileSystem === false;
  if (info.codes.has("reference-check-incomplete") && !noFs) fail(`fixture ${name}`, "reference-check-incomplete in a fixture that runs with a file system");
  if (noFs && (info.codes.has("reference-outside-root") || info.codes.has("reference-not-found"))) fail(`fixture ${name}`, "a fixture without a file system cannot report REF-3 or REF-4 errors");
}
for (const c of codes.keys()) if (!usedCodes.has(c)) fail("tests/conformance", `diagnostic code '${c}' appears in no fixture`);

// ---------------------------------------------------------------- report
const kinds = { rule: 0, definition: 0 };
for (const r of rules) kinds[r.kind]++;
console.log(`grammar: ${grammar.rules.size} productions, ${grammarExamples} examples`);
console.log(`diagnostic codes: ${codes.size}`);
console.log(`rules: ${kinds.rule} rules, ${kinds.definition} definitions; decisions: ${decisionIds.size}`);
console.log(`fixtures: ${loaded.size} (${validCount} valid, ${invalidCount} invalid)`);
if (failures.length) {
  console.error(`\n${failures.length} problem(s):`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("ok");
