// The Typemark extension: a language client for `typemark lsp`. All
// diagnostics, completion and quick fixes come from the server; the
// extension knows no Typemark syntax. The start and restart logic is in
// `controller.ts`; this file only connects it to VS Code.

import * as vscode from "vscode";
import { LanguageClient, TransportKind } from "vscode-languageclient/node";

import { activate as activateController, Client, Disposable } from "./controller";
import { LANGUAGE_ID, ServerCommand } from "./launch";

let running: Disposable | undefined;

function createClient(command: ServerCommand): Client {
  return new LanguageClient(
    "typemark",
    "Typemark",
    { command: command.command, args: command.args, transport: TransportKind.stdio },
    {
      documentSelector: [
        { scheme: "file", language: LANGUAGE_ID },
        { scheme: "untitled", language: LANGUAGE_ID },
      ],
    },
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const activated = await activateController({
    serverPath: () => vscode.workspace.getConfiguration("typemark").get<string>("server.path"),
    createClient,
    showError: (message) => void vscode.window.showErrorMessage(message),
    onDidChangeConfiguration: (listener) => vscode.workspace.onDidChangeConfiguration(listener),
  });
  running = activated;
  context.subscriptions.push(activated);
}

export async function deactivate(): Promise<void> {
  const activated = running;
  running = undefined;
  await activated?.dispose();
}
