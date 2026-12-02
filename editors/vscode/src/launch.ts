// How the extension starts the language server. This module does not import
// `vscode`, so the tests can start the server exactly as the extension does.

/** The language id the extension registers for `.tmd` files. */
export const LANGUAGE_ID = "typemark";

/** The server command when `typemark.server.path` is not set. */
export const DEFAULT_SERVER_PATH = "typemark";

/** The command and arguments that run the server. */
export interface ServerCommand {
  command: string;
  args: string[];
}

/** The server command for the configured `typemark.server.path`. */
export function serverCommand(configuredPath: string | undefined): ServerCommand {
  const path = configuredPath?.trim();
  return { command: path ? path : DEFAULT_SERVER_PATH, args: ["lsp"] };
}

/**
 * The arguments the server process receives. With the stdio transport,
 * vscode-languageclient appends `--stdio` to the command's arguments and
 * speaks the protocol over the process's standard input and output.
 */
export function processArguments(command: ServerCommand): string[] {
  return [...command.args, "--stdio"];
}
