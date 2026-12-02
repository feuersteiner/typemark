// In a headless DOM (jsdom), with the components compiled for the browser:
// mounting builds the same DOM as the expected HTML, and hydrating the server
// output keeps the server's nodes, with no hydration mismatch.

import { window } from "./dom-globals.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { flushSync, hydrate, mount, unmount } from "svelte";
import { Typemark } from "@typemark/svelte";
import { canonical, canonicalChildren, packageDir, validFixtures } from "../support.ts";

test("the components are compiled for the browser here", () => {
  assert.ok(import.meta.resolve("svelte").endsWith("/index-client.js"));
});

test("mounting builds the expected DOM for every valid fixture", () => {
  for (const fixture of validFixtures) {
    const target = window.document.createElement("div");
    const component = mount(Typemark, { target, props: { typemark: fixture.typemark } });
    flushSync();
    assert.deepEqual(canonicalChildren(target.childNodes), canonical(fixture.html ?? ""), fixture.name);
    void unmount(component);
  }
});

test("hydrating the server output of every valid fixture keeps its nodes and the expected DOM", () => {
  const output = path.join(packageDir, "build", "server-render.json");
  mkdirSync(path.dirname(output), { recursive: true });
  const script = fileURLToPath(new URL("server-render.ts", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "./test/register.ts", script, output], { cwd: packageDir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const rendered = JSON.parse(readFileSync(output, "utf8")) as Record<string, string>;
  for (const fixture of validFixtures) {
    const target = window.document.createElement("div");
    target.innerHTML = rendered[fixture.name] ?? "";
    const article = target.querySelector("article");
    assert.ok(article, fixture.name);
    const component = hydrate(Typemark, { target, props: { typemark: fixture.typemark } });
    flushSync();
    assert.equal(target.querySelector("article"), article, `${fixture.name}: hydration replaced the server's nodes`);
    assert.deepEqual(canonicalChildren(target.childNodes), canonical(fixture.html ?? ""), fixture.name);
    void unmount(component);
  }
});
