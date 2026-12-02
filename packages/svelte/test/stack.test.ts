// The depth limits assume Node.js's default stack size. With a smaller stack
// (node --stack-size=400), mounting a document at the client's limit fails,
// although it is within the limit; with the default stack the same cold
// render is exact (cold.test.ts).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CLIENT_DEPTH_LIMIT, renderDepth } from "@typemark/svelte";
import type { ColdCase, ColdResult } from "./cold/shapes.ts";
import { documentOf, quotes } from "./deepest.ts";
import { packageDir, specHtml } from "./support.ts";

test("with a smaller stack than the default, a document at the client's limit fails to mount", async () => {
  const range = { start: "0", end: "0" };
  const typemark = documentOf([quotes(CLIENT_DEPTH_LIMIT - 3, { type: "paragraph", range, children: [{ type: "text", range, value: "deepest" }] })]);
  assert.equal(renderDepth(typemark.document, new Set()), CLIENT_DEPTH_LIMIT);
  const dir = path.join(packageDir, "build", "stack");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "cases.json");
  const spec: ColdCase = { document: "limit", path: "client", overrides: [], shape: "self", env: "development" };
  writeFileSync(file, JSON.stringify({ documents: { limit: { typemark, expected: await specHtml(typemark) } }, cases: [spec] }));
  const script = fileURLToPath(new URL("cold/case.ts", import.meta.url));
  const run = (args: string[]) => {
    const result = spawnSync(process.execPath, [...args, "--import", "./test/register.ts", "--conditions=development", "--conditions=browser", script, file, "0"], { cwd: packageDir, encoding: "utf8" });
    return JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}") as ColdResult;
  };
  assert.equal(run([]).status, "ok");
  assert.equal(run(["--stack-size=400"]).status, "crash");
});
