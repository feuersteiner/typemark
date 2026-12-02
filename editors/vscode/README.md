# Typemark for VS Code

A language client for Typemark (`.tmd`) documents. It registers the `typemark` language for files ending in `.tmd` and starts `typemark lsp` over standard input and output for them and for untitled Typemark documents. The server provides every feature: the core's diagnostics, completion and quick fixes, as [`crates/typemark-lsp`](../../crates/typemark-lsp/README.md) describes.

The extension knows no Typemark syntax. Its language configuration only pairs, auto-closes and surrounds with `[]` and `()`, and it contributes no grammar, so there is no syntax highlighting: a TextMate grammar would be a second, approximate implementation of the syntax.

## Setting

| Setting | Default | Meaning |
| --- | --- | --- |
| `typemark.server.path` | `typemark` | The command run as `typemark lsp`; a bare name is looked up on `PATH`. Changing it restarts the server. |

When the server cannot be started, the extension shows one error message that names the setting; setting a working path then starts the server.

## Development

From this directory (`npm test` passes a glob to `node --test`, which needs Node.js 21 or later; these were run with Node.js 22):

```sh
npm ci
npm run check                 # type-check
npm run build                 # compile to out/
cargo build -p typemark-cli   # the server binary the tests start
npm test                      # build, then run the tests
```

The tests run without VS Code. They check the manifest; drive `src/extension.ts` with small fakes of the `vscode` and `vscode-languageclient` modules (starting, a missing server, restarts on a path change, rapid changes, a client that cannot be stopped, deactivation); and start `target/debug/typemark` (or the binary in `TYPEMARK_SERVER_PATH`) with the command, arguments and stdio transport the extension uses, talking to it with the `vscode-jsonrpc` framing of the language client. The extension is not packaged or published here, and `out/`, `dist/`, `node_modules/` and `.vsix` files stay out of Git.
