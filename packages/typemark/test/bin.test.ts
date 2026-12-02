// `npx typemark` (the package's bin) over every fixture of
// tests/conformance/index.json: `json` and `html` output byte for byte,
// `check` and `html` diagnostics with their positions, and the exit status.
// Then the same runs, and the usage and I/O errors, against the Rust
// `typemark` binary, which must give the same standard output, standard
// error and exit status, so that the two front ends cannot drift apart.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { before, test } from "node:test";

import { SPEC_VERSION } from "typemark";

import {
  binPath,
  conformanceDir,
  expectedCheck,
  expectedStatus,
  fixtureDir,
  fixtures,
  inParallel,
  packageDir,
  run,
  rustTypemark,
  typemark,
  type Fixture,
  type Run,
  type RunOptions,
} from "./support.js";

type Command = "check" | "json" | "html";
const COMMANDS: readonly Command[] = ["check", "json", "html"];

/** How a fixture is fed to the command: its path after some options, or its bytes on standard input. */
type Feed = { kind: "path"; options: readonly string[] } | { kind: "stdin" };

/** The ways each fixture runs: with its own directory as the default root, or, without a file system, both ways the command offers. */
function feeds(fixture: Fixture): Feed[] {
  return fixture.fileSystem
    ? [{ kind: "path", options: [] }]
    : [
        { kind: "path", options: ["--no-file-system"] },
        { kind: "stdin" },
      ];
}

function describeFeed(feed: Feed): string {
  return feed.kind === "stdin" ? "stdin" : feed.options.length === 0 ? "path" : "path, --no-file-system";
}

interface Case {
  fixture: Fixture;
  command: Command;
  feed: Feed;
  args: string[];
  options: RunOptions;
  label: string;
  bin?: Run;
  rust?: Run;
}

const cases: Case[] = [];

before(async () => {
  for (const fixture of fixtures()) {
    for (const command of COMMANDS) {
      for (const feed of feeds(fixture)) {
        const stdin = feed.kind === "stdin";
        cases.push({
          fixture,
          command,
          feed,
          args: stdin ? [command, "-"] : [command, ...feed.options, fixture.input],
          options: stdin ? { stdin: readFileSync(fixture.input) } : {},
          label: stdin ? "<stdin>" : fixture.input,
        });
      }
    }
  }
  const rust = rustTypemark();
  await inParallel(
    cases.flatMap((c) => [
      async () => {
        c.bin = await typemark(c.args, c.options);
      },
      async () => {
        c.rust = await run(rust, c.args, c.options);
      },
    ]),
  );
});

/** Summarises failures by fixture and fails if there are any. */
function finish(t: { diagnostic(message: string): void }, what: string, failed: string[]): void {
  const total = new Set(cases.map((c) => c.fixture.name)).size;
  const failing = new Set(failed.map((f) => f.split(":")[0]));
  t.diagnostic(`${what}: ${total - failing.size} of ${total} fixtures match (${cases.length / COMMANDS.length} runs per command)`);
  assert.deepEqual(failed, [], `${what}: ${failing.size} of ${total} fixtures fail`);
}

function results(c: Case): { bin: Run; rust: Run } {
  assert.ok(c.bin && c.rust, "every case ran");
  return { bin: c.bin, rust: c.rust };
}

for (const command of COMMANDS) {
  test(`the bin's ${command} matches every fixture`, (t) => {
    const failed: string[] = [];
    for (const c of cases.filter((k) => k.command === command)) {
      const { bin } = results(c);
      const where = `${c.fixture.name}: (${describeFeed(c.feed)})`;
      const status = expectedStatus(c.fixture);
      if (bin.status !== status) failed.push(`${where} exit ${bin.status} instead of ${status}`);
      const stderr = bin.stderr.toString("utf8");
      if (command === "json") {
        if (!bin.stdout.equals(c.fixture.expectedJson)) failed.push(`${where} stdout differs from .json`);
        if (stderr !== "") failed.push(`${where} unexpected stderr ${JSON.stringify(stderr)}`);
        continue;
      }
      const expected = expectedCheck(c.fixture, c.label);
      if (stderr !== expected) failed.push(`${where} stderr ${JSON.stringify(stderr)} instead of ${JSON.stringify(expected)}`);
      if (command === "check" && bin.stdout.length > 0) failed.push(`${where} check wrote to stdout`);
      if (command === "html") {
        if (c.fixture.expectedHtml === null) {
          if (bin.stdout.length > 0) failed.push(`${where} HTML written for an invalid document`);
        } else if (!bin.stdout.equals(c.fixture.expectedHtml)) {
          failed.push(`${where} stdout differs from .html`);
        }
      }
    }
    finish(t, `bin ${command}`, failed);
  });
}

test("the bin and the Rust binary agree on every fixture", (t) => {
  const failed: string[] = [];
  for (const c of cases) {
    const { bin, rust } = results(c);
    const where = `${c.fixture.name}: (${c.command}, ${describeFeed(c.feed)})`;
    if (bin.status !== rust.status) failed.push(`${where} exit ${bin.status}, Rust ${rust.status}`);
    if (!bin.stdout.equals(rust.stdout)) failed.push(`${where} stdout differs`);
    if (!bin.stderr.equals(rust.stderr)) {
      failed.push(`${where} stderr ${JSON.stringify(bin.stderr.toString())}, Rust ${JSON.stringify(rust.stderr.toString())}`);
    }
  }
  finish(t, "bin vs Rust binary", failed);
});

/** Runs both front ends with the same arguments and options. */
async function both(args: readonly string[], options: RunOptions = {}): Promise<{ bin: Run; rust: Run }> {
  const [bin, rust] = await Promise.all([typemark(args, options), run(rustTypemark(), args, options)]);
  return { bin, rust };
}

/** Some fixture that is valid and runs with a file system. */
function validFixture(): Fixture {
  const fixture = fixtures().find((f) => f.fileSystem && f.expectedHtml !== null);
  assert.ok(fixture, "a valid fixture with a file system");
  return fixture;
}

test("usage errors are the same as the Rust binary's and exit 2", async () => {
  const file = validFixture().input;
  const lists: string[][] = [[], ["bogus"], ["bogus", file], ["--bogus"], ["-x"]];
  for (const command of COMMANDS) {
    lists.push(
      [command],
      [command, "--bogus", file],
      [command, "-x", file],
      [command, file, "--root"],
      [command, "--root=", file],
      [command, "--root", "", file],
      [command, "--root", ".", "--root", ".", file],
      [command, "--root=.", "--root", ".", file],
      [command, "--root", ".", "--no-file-system", file],
      [command, "--root", ".", "-"],
      [command, file, file],
      [command, "-", file],
      // Arguments are read from left to right: an error before --help or
      // --version wins, and after --root, --help is the root's name.
      [command, "--bogus", "--help", file],
      [command, file, file, "--version"],
      [command, "--root=", "-V"],
    );
  }
  lists.push(["lsp", "--bogus"], ["lsp", "extra"], ["lsp", "--bogus", "--help"], ["lsp", "x", "--version"]);
  let compared = 0;
  for (const args of lists) {
    const { bin, rust } = await both(args);
    const shown = JSON.stringify(args);
    assert.equal(bin.status, 2, `${shown}: ${bin.stderr}`);
    assert.equal(rust.status, 2, `${shown}: ${rust.stderr}`);
    assert.equal(bin.stdout.length, 0, shown);
    assert.equal(bin.stderr.toString(), rust.stderr.toString(), shown);
    assert.match(bin.stderr.toString(), /^typemark: error: .*\nTry 'typemark --help' for more information\.\n$/, shown);
    compared++;
  }
  assert.equal(compared, lists.length);
});

/**
 * The part of an error line that both front ends must agree on: everything
 * but the operating system's description of an error, which comes from the
 * C library for Rust and from libuv for Node.js. They agree on most errors
 * (such as `No such file or directory (os error 2)`), but not all (`Is a
 * directory` against `Illegal operation on a directory`), and differ in
 * format on Windows.
 */
function withoutOsDescription(stderr: string): string {
  return stderr.replace(/: [^:\n]*$/m, ": <os error>");
}

test("I/O errors are the same as the Rust binary's and exit 2", async () => {
  const fixture = validFixture();
  const missing = path.join(fixtureDir, "no-such-fixture.tmd");
  const cases: { args: string[]; options?: RunOptions; exact: boolean }[] = [
    ...COMMANDS.map((command) => ({ args: [command, missing], exact: true })),
    // A directory is not a readable source file.
    { args: ["check", fixtureDir], exact: false },
    // A root that does not exist, or is a file.
    { args: ["check", "--root", path.join(fixtureDir, "no-such-directory"), fixture.input], exact: true },
    { args: ["json", "--root", fixture.input, fixture.input], exact: true },
    // A file outside its root.
    ...COMMANDS.map((command) => ({ args: [command, "--root", path.join(fixtureDir, "images"), fixture.input], exact: true })),
    // After `--`, `-` is a file name, which does not exist here.
    { args: ["json", "--", "-"], exact: true },
  ];
  for (const { args, options, exact } of cases) {
    const { bin, rust } = await both(args, options);
    const shown = JSON.stringify(args);
    assert.equal(bin.status, 2, `${shown}: ${bin.stderr}`);
    assert.equal(rust.status, 2, `${shown}: ${rust.stderr}`);
    assert.equal(bin.stdout.length, 0, shown);
    assert.match(bin.stderr.toString(), /^typemark: error: [^\n]*\n$/, shown);
    if (exact && process.platform !== "win32") assert.equal(bin.stderr.toString(), rust.stderr.toString(), shown);
    else assert.equal(withoutOsDescription(bin.stderr.toString()), withoutOsDescription(rust.stderr.toString()), shown);
  }
});

test("standard output that cannot be written is an I/O error, as in the Rust binary", async () => {
  const fixture = validFixture();
  const input = readFileSync(fixture.input);
  for (const command of ["json", "html"]) {
    const options = { stdin: input, closeStdout: true };
    const { bin, rust } = await both([command, "-"], options);
    assert.equal(bin.status, 2, `${command}: ${bin.stderr}`);
    assert.equal(rust.status, 2, `${command}: ${rust.stderr}`);
    assert.match(bin.stderr.toString(), /^typemark: error: cannot write to standard output: /, command);
    assert.equal(withoutOsDescription(bin.stderr.toString()), withoutOsDescription(rust.stderr.toString()), command);
  }
});

/**
 * Every place the help text allows `--help` or `--version`: alone, after
 * each command, and before or after the file, which is then neither read nor
 * processed (it does not exist in the last case).
 */
function flagPositions(flag: string): string[][] {
  const file = validFixture().input;
  const missing = path.join(fixtureDir, "no-such-fixture.tmd");
  const cases = [[flag]];
  for (const command of COMMANDS) {
    cases.push([command, flag], [command, flag, file], [command, file, flag], [command, missing, flag]);
    cases.push([command, "--no-file-system", flag, file], [command, "--root", fixtureDir, file, flag]);
  }
  return cases;
}

test("--help and --version print what the Rust binary prints, except for lsp", async () => {
  const withoutLsp = (text: string) =>
    text
      .split("\n")
      .filter((line) => !/\blsp\b/.test(line))
      .join("\n");
  const top = await both(["--help"]);
  assert.equal(top.bin.status, 0);
  assert.equal(top.bin.stderr.length, 0);
  assert.equal(withoutLsp(top.bin.stdout.toString()), withoutLsp(top.rust.stdout.toString()));
  assert.match(top.bin.stdout.toString(), /^ {2}lsp {4}Not available from npm/m);
  let compared = 0;
  for (const flag of ["--help", "-h"]) {
    for (const args of flagPositions(flag)) {
      const { bin, rust } = await both(args);
      const shown = JSON.stringify(args);
      assert.equal(bin.status, 0, `${shown}: ${bin.stderr}`);
      assert.equal(rust.status, 0, `${shown}: ${rust.stderr}`);
      assert.deepEqual(bin.stdout, top.bin.stdout, shown);
      assert.deepEqual(rust.stdout, top.rust.stdout, shown);
      assert.equal(bin.stderr.length, 0, shown);
      compared++;
    }
  }
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")) as { version: string };
  for (const flag of ["--version", "-V"]) {
    for (const args of [...flagPositions(flag), ["lsp", flag], ["lsp", "--stdio", flag]]) {
      const { bin, rust } = await both(args);
      const shown = JSON.stringify(args);
      assert.equal(bin.status, 0, `${shown}: ${bin.stderr}`);
      assert.equal(rust.status, 0, `${shown}: ${rust.stderr}`);
      assert.equal(bin.stderr.length, 0, shown);
      assert.deepEqual(bin.stdout, rust.stdout, `${shown}: the package and the Rust command have the same version`);
      assert.equal(bin.stdout.toString(), `typemark ${manifest.version} (spec ${SPEC_VERSION})\n`, shown);
      compared++;
    }
  }
  assert.ok(compared > 0);
});

// Where the platform lets a test pass bytes that are not UTF-8 as an
// argument. Node.js decodes them to U+FFFD, the Rust command sees them raw.
if (process.platform !== "win32") test("a --root= value that is not UTF-8 is the same usage error as in the Rust binary", async () => {
  const file = validFixture().input;
  // The shell's printf makes the byte 0xFF; the arguments come after the
  // program and the command.
  const script = 'b=$(printf "\\377"); exec "$@" "--root=$b" "$FILE"';
  const env = { ...process.env, FILE: file };
  const [bin, rust] = await Promise.all([
    run("/bin/sh", ["-c", script, "sh", process.execPath, binPath(), "check"], { env }),
    run("/bin/sh", ["-c", script, "sh", rustTypemark(), "check"], { env }),
  ]);
  assert.equal(rust.status, 2, rust.stderr.toString());
  assert.equal(bin.status, 2, bin.stderr.toString());
  assert.equal(
    rust.stderr.toString(),
    "typemark: error: '--root=<DIR>' needs a UTF-8 path; write '--root <DIR>' instead\nTry 'typemark --help' for more information.\n",
  );
  assert.equal(bin.stderr.toString(), rust.stderr.toString());
});

test("lsp is not available from npm and exits 2; its --help says so", async () => {
  for (const args of [["lsp"], ["lsp", "--stdio"]]) {
    const bin = await typemark(args, { stdin: new Uint8Array(0) });
    assert.equal(bin.status, 2, JSON.stringify(args));
    assert.equal(bin.stdout.length, 0, JSON.stringify(args));
    assert.equal(
      bin.stderr.toString(),
      "typemark: error: 'lsp' is not available in the npm package: the language server is part of the Rust typemark command (crates/typemark-cli)\n",
    );
  }
  // Help is answered wherever the Rust command answers it, with this
  // package's own text; usage errors and --version match the Rust command
  // (see the tests above).
  for (const args of [["lsp", "--help"], ["lsp", "-h"], ["lsp", "--stdio", "--help"]]) {
    const { bin, rust } = await both(args);
    assert.equal(rust.status, 0, JSON.stringify(args));
    assert.equal(bin.status, 0, JSON.stringify(args));
    assert.equal(bin.stderr.length, 0, JSON.stringify(args));
    assert.match(bin.stdout.toString(), /^The Typemark language server is not available in the npm package\.\n\nUsage: typemark lsp \[--stdio\]\n/);
    assert.match(rust.stdout.toString(), /\nUsage: typemark lsp \[--stdio\]\n/);
  }
});

test("explicit and relative roots give the same output as the Rust binary", async () => {
  const index = path.relative(conformanceDir, fixtureDir);
  const root = path.join(index, "..", index);
  const list = fixtures().filter((f) => f.fileSystem);
  const runs = await inParallel(
    list.map((fixture) => async () => {
      const file = path.join(index, ".", `${fixture.name}.tmd`);
      const higher = ["json", "--root", conformanceDir, fixture.input];
      const relative = ["html", "--root", root, file];
      const bare = ["check", `${fixture.name}.tmd`];
      return [
        { fixture, args: higher, ...(await both(higher)) },
        { fixture, args: relative, ...(await both(relative, { cwd: conformanceDir })) },
        { fixture, args: bare, ...(await both(bare, { cwd: fixtureDir })) },
      ];
    }),
  );
  const failed: string[] = [];
  for (const { fixture, args, bin, rust } of runs.flat()) {
    if (bin.status !== rust.status || !bin.stdout.equals(rust.stdout) || !bin.stderr.equals(rust.stderr)) {
      failed.push(`${fixture.name}: ${JSON.stringify(args)} differs`);
    }
  }
  assert.deepEqual(failed, []);
});
