// The Typemark extension: a language client for `typemark lsp`. All
// diagnostics, completion and quick fixes come from the server; the
// extension knows no Typemark syntax.

import * as vscode from "vscode";
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from "vscode-languageclient/node";

import { LANGUAGE_ID, serverCommand } from "./launch";

let client: LanguageClient | undefined;

function createClient(): LanguageClient {
  const configured = vscode.workspace
    .getConfiguration("typemark")
    .get<string>("server.path");
  const server = serverOptions(configured);
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: "file", language: LANGUAGE_ID },
      { scheme: "untitled", language: LANGUAGE_ID },
    ],
  };
  return new LanguageClient("typemark", "Typemark", server, clientOptions);
}

function serverOptions(configured: string | undefined): ServerOptions {
  const { command, args } = serverCommand(configured);
  return { command, args, transport: TransportKind.stdio };
}

async function start(): Promise<void> {
  client = createClient();
  try {
    await client.start();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(
      `Typemark: cannot start the language server (${message}). ` +
        "Install the typemark command or set typemark.server.path.",
    );
  }
}

async function stop(): Promise<void> {
  const running = client;
  client = undefined;
  if (running) {
    await running.stop();
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration("typemark.server.path")) {
        await stop();
        await start();
      }
    }),
  );
  await start();
}

export function deactivate(): Promise<void> {
  return stop();
}
