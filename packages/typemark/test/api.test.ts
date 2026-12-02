// Every fixture of tests/conformance/index.json through the package's public
// API and the WebAssembly core: the JSON tree byte for byte (serialised as
// spec section 15.4 says, with JSON.stringify), the HTML byte for byte, no
// HTML for an invalid document, and validity. Then the reference root of
// `parseFile`.

import assert from "node:assert/strict";
import { readFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { html, htmlFile, isValid, parse, parseFile, RootError, type Typemark } from "typemark";

import { conformanceDir, diagnosticsOf, fixtureDir, fixtures, packageDir, ruleFixtures } from "./support.js";

/** The JSON output of a tree, as spec section 15.4 serialises it. */
function serialise(typemark: Typemark): string {
  return `${JSON.stringify(typemark, null, 2)}\n`;
}

/** Summarises failures and fails if there are any. */
function finish(t: { diagnostic(message: string): void }, what: string, total: number, failed: string[]): void {
  const failing = new Set(failed.map((f) => f.split(":")[0]));
  t.diagnostic(`${what}: ${total - failing.size} of ${total} fixtures match`);
  assert.deepEqual(failed, [], `${what}: ${failing.size} of ${total} fixtures fail`);
}

test("the JSON tree of every fixture matches through the API", (t) => {
  const all = fixtures();
  const failed: string[] = [];
  for (const fixture of all) {
    const typemark = fixture.fileSystem ? parseFile(fixture.input) : parse(readFileSync(fixture.input));
    if (serialise(typemark) !== fixture.expectedJson.toString("utf8")) {
      failed.push(`${fixture.name}: JSON differs from .json`);
    }
    if (isValid(typemark) !== (fixture.expectedHtml !== null)) {
      failed.push(`${fixture.name}: isValid is ${isValid(typemark)}`);
    }
    // The core's own validity: it gives HTML exactly for valid documents.
    const page = fixture.fileSystem ? htmlFile(fixture.input) : html(readFileSync(fixture.input));
    if (isValid(typemark) !== (page !== null)) failed.push(`${fixture.name}: isValid disagrees with the core`);
  }
  finish(t, "JSON through the API", all.length, failed);
});

test("the HTML of every fixture matches through the API", (t) => {
  const all = fixtures();
  const failed: string[] = [];
  for (const fixture of all) {
    const output = fixture.fileSystem ? htmlFile(fixture.input) : html(readFileSync(fixture.input));
    if (fixture.expectedHtml === null) {
      if (output !== null) failed.push(`${fixture.name}: HTML for an invalid document`);
    } else if (output !== fixture.expectedHtml.toString("utf8")) {
      failed.push(`${fixture.name}: HTML differs from .html`);
    }
  }
  finish(t, "HTML through the API", all.length, failed);
});

test("text and bytes give the same tree when the bytes are UTF-8 text", () => {
  let compared = 0;
  for (const fixture of fixtures().filter((f) => !f.fileSystem)) {
    const input = readFileSync(fixture.input);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
    assert.deepEqual(parse(text), parse(input), fixture.name);
    assert.equal(html(text), html(input), fixture.name);
    compared++;
  }
  assert.ok(compared > 0, "some fixture runs without a file system");
});

test("parse never checks files and warns instead", () => {
  // A fixture whose references all exist: valid with a file system, only
  // partly checked without one.
  const fixture = ruleFixtures("REF-4", "valid").find((f) => f.fileSystem);
  assert.ok(fixture, "a REF-4 fixture with a file system");
  assert.deepEqual(diagnosticsOf(serialise(parseFile(fixture.input))), []);
  const codes = parse(readFileSync(fixture.input)).diagnostics.map((d) => d.code);
  assert.deepEqual(codes, ["reference-check-incomplete"]);
});

// The core caps nesting so that its recursion fits WebAssembly's 1 MiB
// stack; far deeper input than the 64-level fixtures must not trap.
test("nesting far beyond the core's limits does not overflow the WebAssembly stack", () => {
  const n = 10_000;
  const inputs = {
    quotes: `# T\n\n${"> ".repeat(n)}x\n`,
    lists: `# T\n\n${Array.from({ length: 1_000 }, (_, i) => `${"  ".repeat(i)}- x`).join("\n")}\n`,
    emphasis: `# T\n\n${"*".repeat(n)}x${"*".repeat(n)}\n`,
    mixed: `# T\n\n${"*_".repeat(n / 10)}x${"_*".repeat(n / 10)}\n`,
    underline: `# T\n\n${"++".repeat(n)}x${"++".repeat(n)}\n`,
    links: `# T\n\n${"[".repeat(n)}x${"](a)".repeat(n)}\n`,
    images: `# T\n\n${"![".repeat(n)}x${"](a.png)".repeat(n)}\n`,
  };
  for (const [name, source] of Object.entries(inputs)) {
    const typemark = parse(source);
    assert.equal(typemark.document.type, "document", name);
    assert.ok(serialise(typemark).length > 0, name);
    assert.equal(typeof html(source), "string", name);
  }
});

test("parse rejects what is neither text nor bytes", () => {
  assert.throws(() => parse(42 as unknown as string), TypeError);
  assert.throws(() => html({} as unknown as string), TypeError);
});

test("parseFile accepts file URLs and an explicit root", () => {
  const all = fixtures().filter((f) => f.fileSystem);
  const failed: string[] = [];
  for (const fixture of all) {
    const expected = fixture.expectedJson.toString("utf8");
    const viaUrl = serialise(parseFile(pathToFileURL(fixture.input)));
    const withRoot = serialise(parseFile(fixture.input, { root: fixtureDir }));
    const withUrlRoot = serialise(parseFile(fixture.input, { root: pathToFileURL(fixtureDir) }));
    // The root through relative paths with `.` and `..`.
    const relativeRoot = path.join(path.relative(process.cwd(), fixtureDir), "..", path.basename(fixtureDir), ".");
    const relative = serialise(parseFile(fixture.input, { root: relativeRoot }));
    for (const [how, output] of [
      ["file URL", viaUrl],
      ["root", withRoot],
      ["root URL", withUrlRoot],
      ["relative root", relative],
    ] as const) {
      if (output !== expected) failed.push(`${fixture.name}: differs with ${how}`);
    }
    if (htmlFile(fixture.input, { root: fixtureDir }) !== (fixture.expectedHtml?.toString("utf8") ?? null)) {
      failed.push(`${fixture.name}: htmlFile differs with root`);
    }
  }
  assert.deepEqual(failed, []);
});

test("a root above the file resolves references from the file's directory", () => {
  const outside = (typemark: Typemark) =>
    typemark.diagnostics.filter((d) => d.code === "reference-outside-root").map((d) => `${d.range.start}-${d.range.end}`);
  let changed = false;
  for (const fixture of fixtures().filter((f) => f.fileSystem)) {
    const expected = JSON.parse(fixture.expectedJson.toString("utf8")) as Typemark;
    const higher = parseFile(fixture.input, { root: conformanceDir });
    const before = outside(expected);
    if (before.length === 0) {
      assert.equal(serialise(higher), fixture.expectedJson.toString("utf8"), fixture.name);
    } else {
      assert.ok(outside(higher).every((r) => before.includes(r)), fixture.name);
      changed ||= outside(higher).length < before.length;
    }
  }
  assert.ok(changed, "a higher root changes some REF-3 result");
});

test("root problems throw RootError with the command's messages", () => {
  const fixture = fixtures()[0];
  assert.ok(fixture);
  const images = path.join(fixtureDir, "images");
  assert.throws(
    () => parseFile(fixture.input, { root: images }),
    (error: unknown) =>
      error instanceof RootError && error.message === `'${fixture.input}' is outside the root '${images}'`,
  );
  const missing = path.join(fixtureDir, "no-such-directory");
  assert.throws(
    () => parseFile(fixture.input, { root: missing }),
    (error: unknown) => error instanceof RootError && error.message.startsWith(`cannot read root '${missing}': `),
  );
  assert.throws(
    () => htmlFile(fixture.input, { root: fixture.input }),
    (error: unknown) => error instanceof RootError && error.message === `root '${fixture.input}' is not a directory`,
  );
});

test("a file that cannot be read throws the file system's error", () => {
  const missing = path.join(fixtureDir, "no-such-fixture.tmd");
  assert.throws(() => parseFile(missing), { code: "ENOENT" });
  assert.throws(() => htmlFile(missing), { code: "ENOENT" });
});

// Like the Rust command's test, only where creating a symbolic link needs no
// privileges.
if (process.platform !== "win32") test("a root through a symbolic link contains the files it really contains", () => {
  const tmp = path.join(packageDir, "build", "tmp", "root-through-a-link");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const link = path.join(tmp, "fixtures");
  symlinkSync(fixtureDir, link);
  const list = ruleFixtures("REF-4", "valid").filter((f) => f.fileSystem);
  assert.ok(list.length > 0);
  for (const fixture of list) {
    const throughLink = path.join(link, `${fixture.name}.tmd`);
    for (const [root, file] of [
      [link, fixture.input],
      [fixtureDir, throughLink],
    ] as const) {
      const typemark = parseFile(file, { root });
      assert.ok(isValid(typemark), fixture.name);
      assert.equal(serialise(typemark), fixture.expectedJson.toString("utf8"), fixture.name);
    }
  }
});
