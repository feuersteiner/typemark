// Starting, restarting and stopping the language client. This module does
// not import `vscode`: the extension passes in what it needs, so the tests
// can drive the same logic with fakes.

import { ServerCommand, serverCommand } from "./launch";

/** The part of a language client the controller uses. */
export interface Client {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** A configuration change, as `vscode.workspace.onDidChangeConfiguration` reports it. */
export interface ConfigurationChange {
  affectsConfiguration(section: string): boolean;
}

export interface Disposable {
  dispose(): unknown;
}

/** What the controller needs from the editor. */
export interface Host {
  /** The `typemark.server.path` setting. */
  serverPath(): string | undefined;
  createClient(command: ServerCommand): Client;
  showError(message: string): void;
  onDidChangeConfiguration(listener: (change: ConfigurationChange) => unknown): Disposable;
}

/** The setting whose change restarts the server. */
export const SERVER_PATH_SETTING = "typemark.server.path";

/**
 * Runs one language client at a time. Operations run one after another in
 * the order they were asked for, so overlapping changes never leave two
 * clients running.
 */
export class ServerController {
  private client: Client | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly host: Host) {}

  /** Starts a client with the configured server path. */
  start(): Promise<void> {
    return this.enqueue(() => this.startNow());
  }

  /** Stops the current client, if any, then starts a new one. */
  restart(): Promise<void> {
    return this.enqueue(async () => {
      await this.stopNow();
      await this.startNow();
    });
  }

  /** Stops the current client, if any. */
  stop(): Promise<void> {
    return this.enqueue(() => this.stopNow());
  }

  /** Resolves when every operation asked for so far has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.queue.then(operation);
    // A failed operation must not stop later ones from running.
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async startNow(): Promise<void> {
    const command = serverCommand(this.host.serverPath());
    try {
      const client = this.host.createClient(command);
      this.client = client;
      await client.start();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.host.showError(
        `Typemark: cannot start the language server (${reason}). ` +
          `Install the typemark command or set ${SERVER_PATH_SETTING}.`,
      );
    }
  }

  private async stopNow(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (!client) {
      return;
    }
    try {
      await client.stop();
    } catch {
      // A client whose start failed cannot be stopped (vscode-languageclient
      // throws "Client is not running and can't be stopped"); it has no
      // server process left, so there is nothing more to do.
    }
  }
}

/** Starts the server and restarts it whenever the server path changes. */
export async function activate(host: Host): Promise<{ controller: ServerController } & Disposable> {
  const controller = new ServerController(host);
  const listener = host.onDidChangeConfiguration((change) => {
    if (change.affectsConfiguration(SERVER_PATH_SETTING)) {
      void controller.restart();
    }
  });
  await controller.start();
  return {
    controller,
    dispose: () => {
      listener.dispose();
      return controller.stop();
    },
  };
}
