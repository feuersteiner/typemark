// Shared helpers for the tests: the conformance index, the expected outputs
// of a fixture, and running commands.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** packages/typemark. Tests run from build/test/. */
export const packageDir = fileURLToPath(new URL("../../", import.meta.url));
export const repoDir = path.resolve(packageDir, "..", "..");
export const conformanceDir = path.join(repoDir, "tests", "conformance");

interface Index {
  root: string;
  options?: Record<string, { fileSystem?: boolean }>;
  rules: Record<string, { valid: string[]; invalid: string[] }>;
}

export function index(): Index {
  return JSON.parse(readFileSync(path.join(conformanceDir, "index.json"), "utf8")) as Index;
}

/** The fixture directory named by the index's `root`. */
export const fixtureDir = path.join(conformanceDir, ...index().root.split("/"));

/** One fixture of the index. */
export interface Fixture {
  name: string;
  /** Whether it runs with a file system (spec section 18.2). */
  fileSystem: boolean;
  /** The input file. */
  input: string;
  expectedJson: Buffer;
  /** The expected HTML, which exists only for valid fixtures. */
  expectedHtml: Buffer | null;
}

/** Every fixture the index names, sorted by name. */
export function fixtures(): Fixture[] {
  const { rules, options = {} } = index();
  const names = new Set<string>();
  for (const rule of Object.values(rules)) {
    for (const name of [...rule.valid, ...rule.invalid]) names.add(name);
  }
  const list = [...names].sort().map((name) => {
    let expectedHtml: Buffer | null = null;
    try {
      expectedHtml = readFileSync(path.join(fixtureDir, `${name}.html`));
    } catch {
      // Invalid fixtures have no HTML.
    }
    return {
      name,
      fileSystem: options[name]?.fileSystem ?? true,
      input: path.join(fixtureDir, `${name}.tmd`),
      expectedJson: readFileSync(path.join(fixtureDir, `${name}.json`)),
      expectedHtml,
    };
  });
  if (list.length === 0) throw new Error("the index names no fixtures");
  return list;
}

/** The fixtures listed for one kind (`valid` or `invalid`) of one rule. */
export function ruleFixtures(rule: string, kind: "valid" | "invalid"): Fixture[] {
  const listed = index().rules[rule]?.[kind];
  if (listed === undefined) throw new Error(`the index lists no ${kind} fixtures for ${rule}`);
  return fixtures().filter((f) => listed.includes(f.name));
}

interface ExpectedDiagnostic {
  code: string;
  severity: string;
  message: string;
  range: { start: string; end: string };
}

/** The diagnostics of a JSON output. */
export function diagnosticsOf(json: Buffer | string): ExpectedDiagnostic[] {
  return (JSON.parse(json.toString()) as { diagnostics: ExpectedDiagnostic[] }).diagnostics;
}

/** The exit status every command gives for a fixture: 1 when it has an error. */
export function expectedStatus(fixture: Fixture): number {
  return diagnosticsOf(fixture.expectedJson).some((d) => d.severity === "error") ? 1 : 0;
}

/**
 * The source text that ranges point into, for the test's own position
 * oracle: the input without a UTF-8 byte order mark, decoded with U+FFFD for
 * invalid bytes, with U+0000 replaced (ENC-1, ENC-2).
 */
function sourceText(input: Buffer): string {
  const bytes = input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? input.subarray(3) : input;
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).replaceAll("\0", "�");
}

/**
 * The documented position of a UTF-8 byte offset: 1-based line, with LF, CR
 * and CRLF ending lines, and 1-based column in Unicode scalar values. A
 * position on the LF of a CRLF is on the line the CRLF ends, one column after
 * its CR.
 */
export function lineColumn(text: string, offset: number): [number, number] {
  let line = 1;
  let column = 1;
  let bytes = 0;
  const chars = [...text];
  for (let i = 0; i < chars.length && bytes < offset; i++) {
    const c = chars[i] as string;
    bytes += Buffer.byteLength(c);
    const crlf = c === "\r" && chars[i + 1] === "\n";
    if (crlf && bytes < offset) {
      // The whole CRLF is before the offset.
      i += 1;
      bytes += 1;
      line += 1;
      column = 1;
    } else if ((c === "\r" && !crlf) || c === "\n") {
      line += 1;
      column = 1;
    } else {
      // Any other character, or the CR of a CRLF whose LF is at the offset.
      column += 1;
    }
  }
  return [line, column];
}

/** The lines `typemark check` prints for a fixture, labelled as given. */
export function expectedCheck(fixture: Fixture, label: string): string {
  const text = sourceText(readFileSync(fixture.input));
  return diagnosticsOf(fixture.expectedJson)
    .map((d) => {
      const [line, column] = lineColumn(text, Number(d.range.start));
      return `${label}:${line}:${column}: ${d.severity}: ${d.code}: ${d.message}\n`;
    })
    .join("");
}

/** The result of one process. */
export interface Run {
  status: number | null;
  /** Standard output, or empty with `digest`. */
  stdout: Buffer;
  stderr: Buffer;
  /** With `digest`: the SHA-256 and length of standard output. */
  stdoutDigest?: string;
  stdoutLength?: number;
}

export interface RunOptions {
  /** Bytes for standard input; without them standard input is closed. */
  stdin?: Uint8Array;
  cwd?: string;
  /** The environment; by default this process's. */
  env?: NodeJS.ProcessEnv;
  /**
   * Close the reading end of standard output before standard input is
   * written, so that a command that reads standard input first finds its
   * standard output broken when it writes.
   */
  closeStdout?: boolean;
  /** Keep only a digest of standard output, for outputs of hundreds of megabytes. */
  digest?: boolean;
}

/** Runs a command without a shell. */
export function run(command: string, args: readonly string[], options: RunOptions = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? packageDir,
      env: options.env ?? process.env,
      stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const hash = createHash("sha256");
    let length = 0;
    if (options.closeStdout) child.stdout?.destroy();
    else if (options.digest) {
      child.stdout?.on("data", (chunk: Buffer) => {
        hash.update(chunk);
        length += chunk.length;
      });
    } else child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      const result: Run = { status, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
      if (options.digest) {
        result.stdoutDigest = hash.digest("hex");
        result.stdoutLength = length;
      }
      resolve(result);
    });
    if (options.stdin !== undefined && child.stdin) {
      // A child that exits before reading closes the pipe; its status and
      // output are what the test checks.
      child.stdin.on("error", () => {});
      child.stdin.end(options.stdin);
    }
  });
}

/** Runs tasks with as many at a time as there are processors. */
export async function inParallel<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(availableParallelism(), tasks.length) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await (tasks[i] as () => Promise<T>)();
    }
  });
  await Promise.all(workers);
  return results;
}

/** The package's `bin` entry for `typemark`, as an absolute path. */
export function binPath(): string {
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as {
    bin: Record<string, string>;
  };
  const bin = manifest.bin["typemark"];
  if (bin === undefined) throw new Error("package.json has no typemark bin");
  return path.join(packageDir, bin);
}

/** Runs `npx typemark`: the package's bin under this Node.js. */
export function typemark(args: readonly string[], options: RunOptions = {}): Promise<Run> {
  return run(process.execPath, [binPath(), ...args], options);
}

let rustBinary: string | undefined;

/**
 * The Rust `typemark` binary: `TYPEMARK_BIN` if set, otherwise built here
 * with cargo, which also says where it is (respecting `CARGO_TARGET_DIR`).
 * The build is `--locked --offline`: it never changes Cargo.lock and never
 * reaches the network, so the crates the binary needs must already be in
 * cargo's cache (`cargo fetch --locked`).
 */
export function rustTypemark(): string {
  if (rustBinary !== undefined) return rustBinary;
  const fromEnv = process.env["TYPEMARK_BIN"];
  if (fromEnv) return (rustBinary = fromEnv);
  const result = spawnSync(
    "cargo",
    ["build", "--locked", "--offline", "--package", "typemark-cli", "--bin", "typemark", "--message-format", "json-render-diagnostics"],
    { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new Error("cargo could not build the Rust typemark binary offline; run `cargo fetch --locked` first");
  }
  for (const line of result.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    const message = JSON.parse(line) as { reason?: string; executable?: string | null; target?: { name?: string } };
    if (message.reason === "compiler-artifact" && message.target?.name === "typemark" && message.executable) {
      rustBinary = message.executable;
    }
  }
  if (rustBinary === undefined) throw new Error("cargo reported no typemark executable");
  return rustBinary;
}
