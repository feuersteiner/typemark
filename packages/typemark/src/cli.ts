#!/usr/bin/env node
// `npx typemark`: the `check`, `json` and `html` commands of the Rust
// `typemark` command (crates/typemark-cli), run on the WebAssembly core. The
// arguments, standard output, standard error and exit status are the same;
// tests compare the two over every conformance fixture. This file only
// handles arguments and I/O: the outputs, validity and the positions of
// diagnostics come from the core.
//
// `typemark lsp` is not available here: the language server is part of the
// Rust command. Its arguments are read as the Rust command reads them, so
// `--help` (this package's own lsp help) and `--version` answer and usage
// errors are the same, but where the Rust command would start the server
// this one exits 2 with a message that says so.

import { readFileSync, readSync } from "node:fs";

import { RootError, SPEC_VERSION, TypemarkError } from "./common.js";
import { describe, locate } from "./files.js";
import { core } from "./node-core.js";
import type { Files } from "./wasm.js";

/** The size of the pieces read from standard input and written to the output. */
const CHUNK = 1 << 20;

/** The document is valid: it has no diagnostic of severity error. */
const VALID = 0;
/** The document has at least one error. */
const INVALID = 1;
/** A usage or I/O error: nothing was validated, or the result could not be written. */
const FAILURE = 2;

/** A wrong command line. The message is followed by a pointer to `--help`. */
class Usage extends Error {}
/** Any other failure: a file or the root could not be read, or output could not be written. */
class Other extends Error {}

type Output = "check" | "json" | "html";

const COMMANDS: readonly { name: string; summary: string }[] = [
  { name: "check", summary: "Validate a document and print its diagnostics" },
  { name: "json", summary: "Print the JSON tree and diagnostics, even for an invalid document" },
  { name: "html", summary: "Print the HTML of a valid document; print nothing for an invalid one" },
  { name: "lsp", summary: "Not available from npm: the language server is in the Rust typemark command" },
];

const DOCUMENT_HELP = `
Arguments:
  <FILE>  The source file, or - to read standard input (implies --no-file-system)

Options:
  --root <DIR>      Resolve relative references against DIR [default: the directory of FILE]
  --no-file-system  Do not check relative references against files; warn instead
  -h, --help        Print help
  -V, --version     Print version

Exit status: 0 valid, 1 the document has an error, 2 usage or I/O error.
Diagnostics go to standard error, one per line, as
  PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE
with 1-based lines and columns; columns count Unicode characters.
`;

const LSP_UNAVAILABLE =
  "'lsp' is not available in the npm package: the language server is part of the Rust typemark command (crates/typemark-cli)";

/** The help text of `typemark lsp --help` in this package. */
const LSP_HELP = `The Typemark language server is not available in the npm package.

Usage: typemark lsp [--stdio]

The language server is part of the Rust typemark command (crates/typemark-cli);
run its 'typemark lsp' instead. Here, 'typemark lsp' exits with status 2.

Options:
  --stdio        Accepted, as by the Rust command
  -h, --help     Print help
  -V, --version  Print version
`;

function version(): string {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  };
  return manifest.version;
}

async function main(args: readonly string[]): Promise<number> {
  const first = args[0];
  if (first === undefined) throw new Usage("missing command");
  switch (first) {
    case "-h":
    case "--help":
      return printHelp();
    case "-V":
    case "--version":
      return printVersion();
    case "check":
    case "json":
    case "html":
      return run(first, args.slice(1));
    case "lsp":
      return lsp(args.slice(1));
    default:
      throw new Usage(first.startsWith("-") ? `unknown option '${first}'` : `unknown command '${first}'`);
  }
}

async function printHelp(): Promise<number> {
  const width = Math.max(...COMMANDS.map((c) => c.name.length));
  let text =
    `typemark ${version()}\nCheck Typemark (.tmd) documents and write their JSON tree or HTML.\n\n` +
    "Usage: typemark <COMMAND> [OPTIONS] <FILE>\n\nCommands:\n";
  for (const command of COMMANDS) {
    text += `  ${command.name.padEnd(width)}  ${command.summary}\n`;
  }
  text += DOCUMENT_HELP;
  await write(process.stdout, text);
  return VALID;
}

async function printVersion(): Promise<number> {
  await write(process.stdout, `typemark ${version()} (spec ${SPEC_VERSION})\n`);
  return VALID;
}

/** `typemark lsp`: the Rust command's argument handling, without a server. */
async function lsp(args: readonly string[]): Promise<number> {
  for (const arg of args) {
    if (arg === "--stdio") continue;
    if (arg === "-h" || arg === "--help") {
      await write(process.stdout, LSP_HELP);
      return VALID;
    }
    if (arg === "-V" || arg === "--version") return printVersion();
    throw new Usage(arg.startsWith("-") ? `unknown option '${arg}'` : `unexpected argument '${arg}'`);
  }
  throw new Other(LSP_UNAVAILABLE);
}

/** Where the source comes from. */
type Input = { kind: "stdin" } | { kind: "file"; path: string };

/** How relative references are checked. */
type Root = { kind: "default" } | { kind: "directory"; path: string } | { kind: "none" };

async function run(output: Output, args: readonly string[]): Promise<number> {
  const invocation = parseArgs(args);
  if (invocation === "help") return printHelp();
  if (invocation === "version") return printVersion();
  const { input, root } = invocation;
  let source: Uint8Array;
  let label: string;
  if (input.kind === "stdin") {
    source = readStdin();
    label = "<stdin>";
  } else {
    try {
      source = readFileSync(input.path);
    } catch (error) {
      throw new Other(`cannot read '${input.path}': ${describe(error)}`);
    }
    label = input.path;
  }
  let files: Files | null = null;
  if (input.kind === "file" && root.kind !== "none") {
    try {
      files = locate(input.path, root.kind === "directory" ? root.path : undefined);
    } catch (error) {
      if (error instanceof RootError) throw new Other(error.message);
      throw error;
    }
  }
  // Nothing of the document is turned into a JavaScript string: the report,
  // the JSON output and the HTML are copied from the core's memory to the
  // output in chunks, so the size limit is the core's memory, not V8's.
  const valid = core.parse(source, files);
  try {
    if (output !== "json") {
      // Diagnostics first: for a valid document they are warnings, for an
      // invalid one they say why there is no HTML.
      core.render("report");
      await writeReport(label);
    }
    if (output !== "check" && core.render(output) !== null) {
      for (const chunk of core.chunks(CHUNK)) await write(process.stdout, chunk);
    }
  } finally {
    core.release();
  }
  return valid ? VALID : INVALID;
}

/** Writes the core's report with `label:` before each line, in chunks. */
async function writeReport(label: string): Promise<void> {
  const prefix = Buffer.from(`${label}:`);
  let pending: Uint8Array[] = [];
  let size = 0;
  let lineStart = true;
  for (const chunk of core.chunks(CHUNK)) {
    let start = 0;
    while (start < chunk.length) {
      if (lineStart) {
        pending.push(prefix);
        size += prefix.length;
      }
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline + 1;
      pending.push(chunk.subarray(start, end));
      size += end - start;
      lineStart = newline !== -1;
      start = end;
    }
    if (size >= CHUNK) {
      await write(process.stderr, Buffer.concat(pending));
      pending = [];
      size = 0;
    }
  }
  if (size > 0) await write(process.stderr, Buffer.concat(pending));
}

/**
 * Parses the arguments after the command name, from left to right. Help and
 * version are answered as soon as they appear; an error in an earlier
 * argument wins.
 */
function parseArgs(args: readonly string[]): { input: Input; root: Root } | "help" | "version" {
  let file: Input | null = null;
  let root: string | null = null;
  let noFileSystem = false;
  let optionsEnded = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    let positional: Input | null = null;
    if (optionsEnded || !arg.startsWith("-")) positional = { kind: "file", path: arg };
    else if (arg === "-") positional = { kind: "stdin" };
    if (positional !== null) {
      if (file !== null) throw new Usage(`unexpected argument '${arg}'`);
      file = positional;
      continue;
    }
    if (arg === "--") optionsEnded = true;
    else if (arg === "-h" || arg === "--help") return "help";
    else if (arg === "-V" || arg === "--version") return "version";
    else if (arg === "--no-file-system") noFileSystem = true;
    else if (arg === "--root") {
      i += 1;
      const value = args[i];
      if (value === undefined) throw new Usage("'--root' needs a directory");
      root = setRoot(root, value);
    } else if (arg.startsWith("--root=")) {
      // Node.js decodes arguments as UTF-8 with U+FFFD for invalid bytes,
      // where the Rust command sees a path that is not UTF-8.
      if (arg.includes("\uFFFD")) throw new Usage("'--root=<DIR>' needs a UTF-8 path; write '--root <DIR>' instead");
      root = setRoot(root, arg.slice("--root=".length));
    }
    else throw new Usage(`unknown option '${arg}'`);
  }
  if (file === null) throw new Usage("missing <FILE>");
  if (root !== null && noFileSystem) throw new Usage("'--root' cannot be used with '--no-file-system'");
  if (root !== null && file.kind === "stdin") throw new Usage("'--root' cannot be used when reading standard input");
  if (root !== null) return { input: file, root: { kind: "directory", path: root } };
  return { input: file, root: noFileSystem ? { kind: "none" } : { kind: "default" } };
}

function setRoot(current: string | null, value: string): string {
  if (current !== null) throw new Usage("'--root' given more than once");
  if (value === "") throw new Usage("'--root' needs a directory");
  return value;
}

/**
 * Reads standard input to its end, synchronously, so that a read error (such
 * as standard input being a directory) is an error, as in the Rust command.
 * Like Rust's standard library, a closed standard input reads as empty.
 */
function readStdin(): Uint8Array {
  const chunks: Buffer[] = [];
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const buffer = Buffer.allocUnsafe(CHUNK);
    let read: number;
    try {
      read = readSync(0, buffer, 0, buffer.length, null);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      // A non-blocking pipe with nothing to read yet.
      if (code === "EAGAIN") {
        Atomics.wait(pause, 0, 0, 1);
        continue;
      }
      // The end of a pipe on Windows, and a closed standard input.
      if (code === "EOF" || code === "EBADF") break;
      throw new Other(`cannot read standard input: ${describe(error)}`);
    }
    if (read === 0) break;
    chunks.push(buffer.subarray(0, read));
  }
  return Buffer.concat(chunks);
}

/**
 * Writes bytes unchanged and waits until they are handed to the system. As
 * in Rust's standard library, a closed or read-only descriptor (`EBADF`)
 * counts as written.
 */
function write(stream: NodeJS.WriteStream, bytes: Uint8Array | string): Promise<void> {
  const name = stream === process.stdout ? "standard output" : "standard error";
  if (bytes.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    stream.write(bytes, (error) => {
      if (error && (error as { code?: unknown }).code !== "EBADF") {
        reject(new Other(`cannot write to ${name}: ${describe(error)}`));
      } else {
        resolve();
      }
    });
  });
}

// Write errors are reported through the callbacks of `write`, not as
// unhandled stream errors.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

main(process.argv.slice(2)).then(
  (status) => {
    process.exitCode = status;
  },
  (error: unknown) => {
    if (error instanceof Usage) {
      process.stderr.write(`typemark: error: ${error.message}\nTry 'typemark --help' for more information.\n`);
    } else if (error instanceof Other || error instanceof TypemarkError) {
      process.stderr.write(`typemark: error: ${error.message}\n`);
    } else {
      process.stderr.write(`typemark: error: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    process.exitCode = FAILURE;
  },
);
