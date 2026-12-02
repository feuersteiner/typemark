// Support for the client tests: mounting, hydrating, and server rendering in
// a separate process.

import { window } from "./dom-globals.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flushSync, hydrate, mount, unmount } from "svelte";
import type { Typemark as Tree } from "typemark";
import { Typemark } from "@typemark/svelte";
import { compareNodes, type Rule } from "../html-compare.ts";
import { packageDir } from "../support.ts";

/** Server-renders documents, by name, in a Node.js process whose components are compiled for the server. */
export function serverRender(documents: Record<string, Tree>): Record<string, string> {
  const dir = path.join(packageDir, "build", "server-render");
  mkdirSync(dir, { recursive: true });
  const input = path.join(dir, `${process.pid}-input.json`);
  const output = path.join(dir, `${process.pid}-output.json`);
  writeFileSync(input, JSON.stringify(documents));
  const script = fileURLToPath(new URL("server-render.ts", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "./test/register.ts", script, input, output], { cwd: packageDir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(readFileSync(output, "utf8")) as Record<string, string>;
}

/** Mounts a document, compares the DOM with the expected HTML, and returns the rules the comparison needed. */
export function mountAndCompare(typemark: Tree, expected: string, name = ""): Set<Rule> {
  const target = window.document.createElement("div");
  const component = mount(Typemark, { target, props: { typemark } });
  try {
    flushSync();
    return compareNodes(target.childNodes, expected, name);
  } finally {
    void unmount(component);
  }
}

/**
 * Hydrates server HTML, checks that the server's nodes are kept, compares the
 * DOM with the expected HTML, and returns the rules the comparison needed.
 */
export function hydrateAndCompare(typemark: Tree, server: string, expected: string, name = ""): Set<Rule> {
  const target = window.document.createElement("div");
  target.innerHTML = server;
  const article = target.querySelector("article");
  assert.ok(article, name);
  const component = hydrate(Typemark, { target, props: { typemark } });
  try {
    flushSync();
    assert.equal(target.querySelector("article"), article, `${name}: hydration replaced the server's nodes`);
    return compareNodes(target.childNodes, expected, name);
  } finally {
    void unmount(component);
  }
}
