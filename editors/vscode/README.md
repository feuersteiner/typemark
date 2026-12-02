# Typemark for VS Code

A language client for Typemark (`.tmd`) documents. It registers the `typemark` language for `.tmd` files and starts `typemark lsp` over standard input and output, which provides every feature: the core's diagnostics as you type, completion of property names, structural values, field types and rules, and quick fixes. See [`crates/typemark-lsp`](../../crates/typemark-lsp/README.md) for exactly what the server offers.

The extension knows no Typemark syntax itself. Its language configuration only pairs and auto-closes `[]` and `()`. It has no syntax highlighting: a TextMate grammar would be a second, approximate implementation of the syntax.

## Requirements

The `typemark` command (`cargo install --path crates/typemark-cli` from this repository, or a build of it) on `PATH`, or its path in the `typemark.server.path` setting.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `typemark.server.path` | `typemark` | The command run as `typemark lsp`; a bare name is looked up on `PATH`. Changing it restarts the server. |
| `typemark.trace.server` | `off` | `messages` or `verbose` traces the protocol in the Typemark output channel. |

## Development

From this directory, with Node.js 18 or later:

```sh
npm ci
npm run check                     # type-check
npm run build                     # compile to out/
cargo build -p typemark-cli       # the server binary the tests start
npm test                          # build, then run the tests
```

The tests run without an editor: they check the manifest's contributions and start `target/debug/typemark` (or the binary in `TYPEMARK_SERVER_PATH`) with the same command, arguments and stdio transport the extension uses, then talk to it with the `vscode-jsonrpc` framing the language client uses.

To try the extension in VS Code, build it and open this directory as an extension development host (`code --extensionDevelopmentPath=editors/vscode` from the repository root). Nothing here packages or publishes the extension; `out/`, `node_modules/` and `.vsix` files stay out of Git.
