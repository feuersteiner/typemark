// The depth limit assumes Node.js's default stack size. With a smaller stack
// (node --stack-size=400), React's server renderer loses content of the
// deepest document the core produces, without overrides and without an
// error, although that document is within the limit; with the default stack
// the same cold render is exact (cold.test.ts).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderDepth, DEPTH_LIMIT } from "@typemark/react";
import { coldDocuments } from "./cold/documents.js";
import type { ColdCase, ColdResult } from "./cold/shapes.js";

test("with a smaller stack than the default, the deepest core document loses content on the server", async () => {
  const deepest = (await coldDocuments()).find((d) => d.name === "the deepest the core produces");
  assert.ok(deepest);
  assert.ok(renderDepth(deepest.typemark.document, new Set()) <= DEPTH_LIMIT);
  const dir = fileURLToPath(new URL("../stack/", import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = `${dir}cases.json`;
  const spec: ColdCase = { document: deepest.name, path: "server-static", overrides: [], shape: "direct", env: "development" };
  writeFileSync(file, JSON.stringify({ documents: { [deepest.name]: { typemark: deepest.typemark, expected: deepest.expected } }, cases: [spec] }));
  const script = fileURLToPath(new URL("cold/case.js", import.meta.url));
  const run = (args: string[]) => {
    const result = spawnSync(process.execPath, [...args, script, file, "0"], { encoding: "utf8", env: { ...process.env, NODE_ENV: "development" } });
    return JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}") as ColdResult;
  };
  assert.equal(run([]).status, "ok");
  assert.equal(run(["--stack-size=400"]).status, "wrong");
});
