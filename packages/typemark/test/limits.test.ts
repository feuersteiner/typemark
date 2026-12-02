// Failures of the WebAssembly core and their limits: no input leaves the
// core unusable, every failure throws a `TypemarkError` with its reason, a
// large document's memory is released, and errors of the file system
// callback come back as ordinary JavaScript errors.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { html, isValid, parse, parseFile, TypemarkError, type TypemarkErrorReason } from "typemark";

import { fixtures } from "./support.js";

/** The core module that the package's entry point uses (the same module instance). */
const internal = (await import(new URL("../../dist/node-core.js", import.meta.url).href)) as typeof import("../src/node-core.js");
const { core } = internal;

/** A valid fixture without a file system, to check that the core still works. */
const fixture = fixtures().find((f) => !f.fileSystem && f.expectedHtml !== null);
assert.ok(fixture);
const input = readFileSync(fixture.input);

function stillWorks(): void {
  assert.equal(`${JSON.stringify(parse(input), null, 2)}\n`, fixture?.expectedJson.toString("utf8"));
  assert.equal(html(input), fixture?.expectedHtml?.toString("utf8"));
}

function failsWith(reason: TypemarkErrorReason, run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof TypemarkError, String(error));
    assert.equal(error.name, "TypemarkError");
    assert.equal(error.reason, reason, error.message);
    return true;
  });
}

test("input too large for the core throws input-too-large, again and again, and the core keeps working", () => {
  // More than 32 bits can address: refused before the core is called.
  failsWith("input-too-large", () => parse(new Uint8Array(2 ** 32)));
  stillWorks();
  // Addressable, but more than the core's memory can hold next to the
  // program: the core says so without stopping.
  for (let i = 0; i < 3; i++) {
    failsWith("input-too-large", () => parse(new Uint8Array(3e9)));
    stillWorks();
  }
});

test("a core that stops for lack of memory throws core-failed and is restarted", () => {
  // 2.1 GB fits the input buffer, but the core's copy of the text does not.
  const before = core.instances;
  failsWith("core-failed", () => html(new Uint8Array(2.1e9)));
  assert.equal(core.instantiated, false, "the stopped instance is dropped");
  stillWorks();
  assert.equal(core.instantiated, true);
  assert.equal(core.instances, before + 1, "one new instance");
});

test("a result too long for a JavaScript string throws output-too-large; its HTML still works", () => {
  // About 600 MB of JSON: more than V8's longest string.
  const source = `# T\n\n${"a\n".repeat(1_500_000)}`;
  failsWith("output-too-large", () => parse(source));
  const page = html(source);
  assert.ok(page !== null && page.startsWith('<article class="typemark-document">'));
  stillWorks();
});

test("the memory of a large document is released with its instance", () => {
  // Dense lines need far more than RETAINED_MEMORY in the core.
  const typemark = parse(`# T\n\n${"a\n".repeat(200_000)}`);
  assert.ok(isValid(typemark));
  assert.equal(core.instantiated, false, "an instance with grown memory is dropped after use");
  stillWorks();
  assert.equal(core.instantiated, true, "small documents keep their instance");
});

test("an error thrown by the file system callback is rethrown after the parse and the core keeps working", () => {
  const source = new TextEncoder().encode("# T\n\nSee [the guide](docs/guide.pdf) and ![x](images/photo.png).\n");
  const boom = new Error("boom");
  let calls = 0;
  assert.throws(
    () =>
      core.parse(source, {
        directory: [],
        exists: () => {
          calls++;
          throw boom;
        },
      }),
    (error: unknown) => error === boom,
  );
  assert.equal(calls, 1, "the callback is not called again after it threw");
  assert.equal(core.instantiated, true, "no trap: the instance is kept");
  stillWorks();

  // A nested call from inside the callback is refused with a TypemarkError,
  // and that refusal comes back the same way.
  const before = core.instances;
  failsWith("nested-call", () =>
    core.parse(source, {
      directory: [],
      exists: () => {
        parse("# T\n");
        return true;
      },
    }),
  );
  assert.equal(core.instances, before, "a refused nested call keeps the instance");
  stillWorks();
  const withFiles = fixtures().find((f) => f.fileSystem && f.expectedHtml !== null);
  assert.ok(withFiles);
  assert.equal(`${JSON.stringify(parseFile(withFiles.input), null, 2)}\n`, withFiles.expectedJson.toString("utf8"));
});

test("errors in reading the caller's input are the caller's: rethrown, and the instance is kept", () => {
  stillWorks();
  const before = core.instances;

  // A view of a detached buffer would read as an empty document.
  const detached = new Uint8Array(8);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  assert.throws(() => parse(detached), (error: unknown) => error instanceof TypeError && /detached/.test(String(error)));
  assert.throws(() => html(detached), TypeError);

  // A Proxy of a Uint8Array whose reads throw: its error comes back unchanged.
  const boom = new Error("reading the source failed");
  const proxy = new Proxy(new Uint8Array(new TextEncoder().encode("# T\n")), {
    get(target, key) {
      if (key === "length" || key === "buffer") return Reflect.get(target, key);
      throw boom;
    },
  });
  assert.throws(() => parse(proxy), (error: unknown) => error === boom);
  assert.throws(() => core.parse(proxy, null), (error: unknown) => error === boom);

  assert.equal(core.instances, before, "no new instance: these are not failures of the core");
  stillWorks();
  assert.equal(core.instances, before);
});

test("a lone surrogate in a string becomes U+FFFD without a diagnostic; bytes keep their invalid-utf8", () => {
  const fromString = parse("# T\n\nx\uD800y\n");
  assert.deepEqual(fromString, parse(new TextEncoder().encode("# T\n\nx�y\n")));
  assert.deepEqual(fromString.diagnostics, []);
  const fromBytes = parse(new Uint8Array([...new TextEncoder().encode("# T\n\nx"), 0xed, 0xa0, 0x80, 0x79, 0x0a]));
  assert.ok(fromBytes.diagnostics.some((d) => d.code === "invalid-utf8"));
});
