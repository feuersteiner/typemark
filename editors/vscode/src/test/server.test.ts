// Starts the built `typemark` binary exactly as the extension does (the same
// command, arguments and stdio transport) and speaks to it with the
// vscode-jsonrpc framing that vscode-languageclient uses. No editor runs.
//
// The binary is `target/debug/typemark` (build it with
// `cargo build -p typemark-cli`), or the path in TYPEMARK_SERVER_PATH.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import {
  createMessageConnection,
  MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-jsonrpc/node";

import { processArguments, serverCommand } from "../launch";

const repository = path.resolve(__dirname, "../../../..");
const conformance = path.join(repository, "tests", "conformance");

function serverPath(): string {
  const configured = process.env.TYPEMARK_SERVER_PATH;
  if (configured) {
    return configured;
  }
  const binary = process.platform === "win32" ? "typemark.exe" : "typemark";
  const built = path.join(repository, "target", "debug", binary);
  assert.ok(
    fs.existsSync(built),
    `${built} does not exist: run \`cargo build -p typemark-cli\` first`,
  );
  return built;
}

interface Diagnostic {
  code: string;
  message: string;
  range: { start: { line: number; character: number } };
}

/** A fixture that runs with a file system, with its expected codes. */
function fixtureWith(code: string): { file: string; codes: string[] } {
  const index = JSON.parse(fs.readFileSync(path.join(conformance, "index.json"), "utf8"));
  const names = new Set<string>();
  for (const rule of Object.values(index.rules) as { invalid: string[] }[]) {
    rule.invalid.forEach((n) => names.add(n));
  }
  for (const name of [...names].sort()) {
    if (index.options?.[name]?.fileSystem === false) {
      continue;
    }
    const base = path.join(conformance, index.root, name);
    const expected = JSON.parse(fs.readFileSync(`${base}.json`, "utf8"));
    const codes: string[] = expected.diagnostics.map((d: Diagnostic) => d.code);
    if (codes.includes(code)) {
      return { file: `${base}.tmd`, codes };
    }
  }
  throw new Error(`no fixture has ${code}`);
}

test("the server starts as the extension starts it and answers", async () => {
  const command = serverCommand(serverPath());
  const child = spawn(command.command, processArguments(command), {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  const connection: MessageConnection = createMessageConnection(
    new StreamMessageReader(child.stdout),
    new StreamMessageWriter(child.stdin),
  );
  const published = new Map<string, (d: Diagnostic[]) => void>();
  connection.onNotification(
    "textDocument/publishDiagnostics",
    (params: { uri: string; diagnostics: Diagnostic[] }) => {
      published.get(params.uri)?.(params.diagnostics);
    },
  );
  connection.listen();
  const open = (uri: string, text: string) =>
    new Promise<Diagnostic[]>((resolve) => {
      published.set(uri, resolve);
      void connection.sendNotification("textDocument/didOpen", {
        textDocument: { uri, languageId: "typemark", version: 1, text },
      });
    });

  const fixtures = path.join(conformance, "fixtures");
  const initialized: { capabilities: Record<string, unknown> } = await connection.sendRequest(
    "initialize",
    {
      processId: process.pid,
      rootUri: null,
      workspaceFolders: [{ uri: pathToFileURL(fixtures).href, name: "fixtures" }],
      capabilities: {
        textDocument: {
          completion: { completionItem: { snippetSupport: true } },
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix"] } } },
        },
      },
    },
  );
  assert.equal(initialized.capabilities.positionEncoding, "utf-16");
  await connection.sendNotification("initialized", {});

  // Diagnostics of a conformance fixture, then the quick fix for them.
  const fixture = fixtureWith("blank-line-required");
  const uri = pathToFileURL(fixture.file).href;
  const diagnostics = await open(uri, fs.readFileSync(fixture.file, "utf8"));
  assert.deepEqual(
    diagnostics.map((d) => d.code),
    fixture.codes,
  );
  const blank = diagnostics.find((d) => d.code === "blank-line-required");
  const actions: { kind: string; diagnostics: Diagnostic[] }[] = await connection.sendRequest(
    "textDocument/codeAction",
    {
      textDocument: { uri },
      range: blank!.range,
      context: { diagnostics: [blank] },
    },
  );
  assert.ok(
    actions.some((a) => a.kind === "quickfix" && a.diagnostics[0].code === "blank-line-required"),
  );

  // Completion of property names after `@`.
  await open("untitled:Untitled-1", "# Notes\n@");
  const items: { label: string }[] = await connection.sendRequest("textDocument/completion", {
    textDocument: { uri: "untitled:Untitled-1" },
    position: { line: 1, character: 1 },
  });
  assert.ok(items.some((i) => i.label === "author"));

  await connection.sendRequest("shutdown");
  await connection.sendNotification("exit");
  assert.equal(await exited, 0);
  connection.dispose();
});

test("the default server path `typemark` is looked up on PATH", async () => {
  // A directory whose only `typemark` is the built binary, as all of PATH.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "typemark-path-"));
  try {
    const name = process.platform === "win32" ? "typemark.exe" : "typemark";
    fs.copyFileSync(serverPath(), path.join(dir, name));
    fs.chmodSync(path.join(dir, name), 0o755);
    const command = serverCommand(undefined);
    assert.equal(command.command, "typemark");
    const child = spawn(command.command, processArguments(command), {
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...process.env, PATH: dir },
    });
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    const connection = createMessageConnection(
      new StreamMessageReader(child.stdout),
      new StreamMessageWriter(child.stdin),
    );
    connection.listen();
    const result: { serverInfo: { name: string } } = await connection.sendRequest("initialize", {
      processId: process.pid,
      rootUri: null,
      capabilities: {},
    });
    assert.equal(result.serverInfo.name, "typemark");
    await connection.sendRequest("shutdown");
    await connection.sendNotification("exit");
    assert.equal(await exited, 0);
    connection.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
