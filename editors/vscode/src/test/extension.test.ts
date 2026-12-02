// Drives the real `extension.ts` (and through it `controller.ts`) without
// VS Code: `vscode` and `vscode-languageclient/node` are replaced by small
// fakes written here. The fake client follows vscode-languageclient 9.0.1
// where it matters: starting fails when the server cannot be launched, and
// stopping a client whose start failed throws.

import assert from "node:assert/strict";
import * as path from "node:path";
import { beforeEach, test } from "node:test";

import Module = require("node:module");

type State = "initial" | "running" | "startFailed" | "stopped";

interface ServerOptions {
  command: string;
  args: string[];
  transport: number;
}

class FakeClient {
  state: State = "initial";
  stops = 0;
  failStop = false;
  constructor(
    readonly id: string,
    readonly name: string,
    readonly serverOptions: ServerOptions,
    readonly clientOptions: { documentSelector: unknown },
  ) {
    world.clients.push(this);
  }
  async start(): Promise<void> {
    if (world.missing.has(this.serverOptions.command)) {
      this.state = "startFailed";
      throw new Error(`Launching server using command ${this.serverOptions.command} failed.`);
    }
    this.state = "running";
  }
  async stop(): Promise<void> {
    this.stops += 1;
    if (this.failStop) {
      throw new Error("stop failed");
    }
    if (this.state === "startFailed") {
      throw new Error("Client is not running and can't be stopped. It's current state is: startFailed");
    }
    this.state = "stopped";
  }
}

type Listener = (change: { affectsConfiguration(section: string): boolean }) => unknown;

const world = {
  clients: [] as FakeClient[],
  errors: [] as string[],
  listeners: new Set<Listener>(),
  settings: new Map<string, string>(),
  missing: new Set<string>(),
};

const fakeVscode = {
  workspace: {
    getConfiguration: (section: string) => ({
      get: <T>(key: string): T | undefined => world.settings.get(`${section}.${key}`) as T | undefined,
    }),
    onDidChangeConfiguration: (listener: Listener) => {
      world.listeners.add(listener);
      return { dispose: () => world.listeners.delete(listener) };
    },
  },
  window: {
    showErrorMessage: (message: string) => {
      world.errors.push(message);
      return Promise.resolve(undefined);
    },
  },
};

const fakeClientModule = { LanguageClient: FakeClient, TransportKind: { stdio: 0, ipc: 1, pipe: 2 } };

// Serve the fakes to `require`.
// eslint-free cast: Module's loader is not in its public typings.
const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const originalLoad = loader._load;
loader._load = function (request: string, ...rest: unknown[]) {
  if (request === "vscode") {
    return fakeVscode;
  }
  if (request === "vscode-languageclient/node") {
    return fakeClientModule;
  }
  return originalLoad.call(this, request, ...rest);
};

interface Extension {
  activate(context: { subscriptions: { dispose(): unknown }[] }): Promise<void>;
  deactivate(): Promise<void>;
}

/** A fresh copy of the extension module. */
function load(): Extension {
  for (const file of ["extension.js", "controller.js"]) {
    delete require.cache[path.join(__dirname, "..", file)];
  }
  return require("../extension") as Extension;
}

function change(setting: string): void {
  for (const listener of world.listeners) {
    listener({
      affectsConfiguration: (section) => setting === section || setting.startsWith(`${section}.`),
    });
  }
}

/** Lets every pending operation of the fakes finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const running = () => world.clients.filter((c) => c.state === "running");

beforeEach(() => {
  world.clients = [];
  world.errors = [];
  world.listeners.clear();
  world.settings.clear();
  world.missing.clear();
});

test("starts `typemark lsp` over stdio for typemark documents", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  assert.equal(world.clients.length, 1);
  const client = world.clients[0];
  assert.deepEqual(client.serverOptions, { command: "typemark", args: ["lsp"], transport: 0 });
  assert.deepEqual(client.clientOptions.documentSelector, [
    { scheme: "file", language: "typemark" },
    { scheme: "untitled", language: "typemark" },
  ]);
  assert.equal(client.state, "running");
  await extension.deactivate();
});

test("uses the configured server path", async () => {
  world.settings.set("typemark.server.path", "/opt/bin/typemark");
  const extension = load();
  await extension.activate({ subscriptions: [] });
  assert.equal(world.clients[0].serverOptions.command, "/opt/bin/typemark");
  await extension.deactivate();
});

test("a missing server shows one error, and setting the path starts it", async () => {
  world.missing.add("typemark");
  const extension = load();
  await extension.activate({ subscriptions: [] });
  assert.equal(world.clients[0].state, "startFailed");
  assert.equal(world.errors.length, 1);
  assert.match(world.errors[0], /cannot start the language server/);
  assert.match(world.errors[0], /Install the typemark command or set typemark\.server\.path/);

  world.settings.set("typemark.server.path", "/opt/bin/typemark");
  change("typemark.server.path");
  await settle();
  assert.equal(world.clients.length, 2);
  assert.equal(world.clients[1].serverOptions.command, "/opt/bin/typemark");
  assert.equal(world.clients[1].state, "running");
  assert.equal(world.errors.length, 1);
  await extension.deactivate();
});

test("a change while running restarts the server once", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  change("typemark.server.path");
  await settle();
  assert.equal(world.clients.length, 2);
  assert.equal(world.clients[0].state, "stopped");
  assert.equal(world.clients[0].stops, 1);
  assert.deepEqual(running(), [world.clients[1]]);
  await extension.deactivate();
});

test("other settings do not restart the server", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  change("typemark.trace.server");
  change("editor.fontSize");
  change("typemark");
  await settle();
  assert.equal(world.clients.length, 1);
  await extension.deactivate();
});

test("rapid changes leave exactly one running client", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  for (let i = 0; i < 5; i++) {
    world.settings.set("typemark.server.path", `typemark-${i}`);
    change("typemark.server.path");
  }
  await settle();
  assert.equal(world.clients.length, 6);
  assert.deepEqual(running(), [world.clients[5]]);
  assert.equal(world.clients[5].serverOptions.command, "typemark-4");
  for (const client of world.clients.slice(0, 5)) {
    assert.equal(client.state, "stopped");
  }
  await extension.deactivate();
});

test("a client whose stop fails does not block the next start", async () => {
  const extension = load();
  await extension.activate({ subscriptions: [] });
  world.clients[0].failStop = true;
  change("typemark.server.path");
  await settle();
  assert.equal(world.clients.length, 2);
  assert.equal(world.clients[1].state, "running");
  await extension.deactivate();
});

test("deactivating stops the server and ends restarts", async () => {
  const extension = load();
  const context = { subscriptions: [] as { dispose(): unknown }[] };
  await extension.activate(context);
  assert.equal(context.subscriptions.length, 1);
  await extension.deactivate();
  assert.equal(world.clients[0].state, "stopped");
  assert.deepEqual(running(), []);
  change("typemark.server.path");
  await settle();
  assert.equal(world.clients.length, 1);
  // VS Code also disposes the subscription; that is harmless.
  await context.subscriptions[0].dispose();
  assert.equal(world.clients[0].stops, 1);
});
