// The extension manifest's contributions: `.tmd` only, no grammar, and the
// server path setting.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

import { DEFAULT_SERVER_PATH, LANGUAGE_ID, serverCommand } from "../launch";

const root = path.resolve(__dirname, "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("registers the typemark language for .tmd files only", () => {
  const languages = manifest.contributes.languages;
  assert.equal(languages.length, 1);
  assert.equal(languages[0].id, LANGUAGE_ID);
  assert.deepEqual(languages[0].extensions, [".tmd"]);
  assert.equal(languages[0].filenames, undefined);
  assert.equal(languages[0].filenamePatterns, undefined);
  assert.deepEqual(manifest.activationEvents, [`onLanguage:${LANGUAGE_ID}`]);
});

test("contributes no grammar or other syntax knowledge", () => {
  assert.equal(manifest.contributes.grammars, undefined);
  assert.equal(manifest.contributes.snippets, undefined);
  const configuration = JSON.parse(
    fs.readFileSync(path.join(root, manifest.contributes.languages[0].configuration), "utf8"),
  );
  assert.deepEqual(configuration, {
    brackets: [
      ["[", "]"],
      ["(", ")"],
    ],
    autoClosingPairs: [
      { open: "[", close: "]" },
      { open: "(", close: ")" },
    ],
    surroundingPairs: [
      ["[", "]"],
      ["(", ")"],
    ],
  });
});

test("the server path setting defaults to typemark on PATH", () => {
  const setting = manifest.contributes.configuration.properties["typemark.server.path"];
  assert.equal(setting.type, "string");
  assert.equal(setting.default, DEFAULT_SERVER_PATH);
  assert.deepEqual(serverCommand(undefined), { command: "typemark", args: ["lsp"] });
  assert.deepEqual(serverCommand("  "), { command: "typemark", args: ["lsp"] });
  assert.deepEqual(serverCommand(" /opt/bin/typemark "), {
    command: "/opt/bin/typemark",
    args: ["lsp"],
  });
});

test("the entry point is built", () => {
  assert.equal(manifest.main, "./out/extension.js");
  assert.ok(fs.existsSync(path.join(root, manifest.main)));
});

test("the only setting is the server path", () => {
  assert.deepEqual(Object.keys(manifest.contributes.configuration.properties), [
    "typemark.server.path",
  ]);
});

test("nothing is packaged or published, and build output stays out of Git", () => {
  assert.equal(manifest.private, true);
  assert.deepEqual(Object.keys(manifest.scripts).sort(), ["build", "check", "test"]);
  assert.equal(manifest.scripts.check, "tsc -p . --noEmit");
  assert.equal(manifest.scripts.build, "tsc -p .");
  assert.match(manifest.scripts.test, /^npm run build && node --test /);
  const ignored = fs.readFileSync(path.join(root, ".gitignore"), "utf8").split("\n");
  for (const entry of ["node_modules/", "out/", "dist/", "*.vsix"]) {
    assert.ok(ignored.includes(entry), entry);
  }
});
