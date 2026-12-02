#!/usr/bin/env node
// Runs every fixture of tests/conformance/index.json through an installed
// `typemark` command, as a user would run it, and compares the results with
// the expected files: `json` and `html` standard output byte for byte, the
// exit status of `check`, `json` and `html`, and the diagnostics that `check`
// and `html` write to standard error. Each fixture uses its own directory as
// the root; a fixture whose index options set `"fileSystem": false` runs with
// `--no-file-system` and again from standard input.
//
// It contains no Typemark parsing. Expected outputs are the fixture files;
// the expected diagnostics are the `diagnostics` member of the expected JSON,
// whose code, severity and message each standard error line must end with.
// Their line and column are only checked to be numbers, because computing
// them needs the source text that only the core defines.
//
// Usage, from anywhere (Node.js 18 or later, no dependencies):
//   node .github/scripts/run-fixtures.mjs --bin <command> [--expect-version <v>]
//   node .github/scripts/run-fixtures.mjs --npx <dir> [--expect-version <v>]
//
// --bin runs a `typemark` executable: a path, or a name looked up on PATH.
// --npx runs `npx --no -- typemark` in <dir>, a project with the npm package
// installed. --expect-version fails unless `--version` prints that tool
// version first.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const conformanceDir = path.join(repoDir, "tests", "conformance");
const COMMANDS = ["check", "json", "html"];

function usage(message) {
  console.error(`run-fixtures: ${message}`);
  console.error("usage: run-fixtures.mjs (--bin <command> | --npx <dir>) [--expect-version <version>]");
  process.exit(2);
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (!["--bin", "--npx", "--expect-version"].includes(arg)) usage(`unknown argument '${arg}'`);
    if (value === undefined) usage(`${arg} needs a value`);
    options[arg.slice(2)] = value;
    i++;
  }
  if ((options.bin === undefined) === (options.npx === undefined)) usage("give exactly one of --bin and --npx");
  return options;
}

/** How to start the tool under test. */
function tool(options) {
  if (options.bin !== undefined) {
    // A path relative to the current directory, or a bare name for PATH.
    const bin = options.bin.includes("/") || options.bin.includes("\\") ? path.resolve(options.bin) : options.bin;
    return { name: bin, run: (args, input) => spawn(bin, args, { input }) };
  }
  const dir = path.resolve(options.npx);
  // On Windows npx is a batch file, which Node.js only starts through the
  // shell. Arguments are then quoted for cmd.exe; none of them contains a
  // double quote (fixture names are lowercase letters, digits and hyphens).
  const windows = process.platform === "win32";
  const quote = (arg) => {
    if (arg.includes('"')) throw new Error(`cannot quote ${arg} for cmd.exe`);
    return windows ? `"${arg}"` : arg;
  };
  return {
    name: `npx --no -- typemark (in ${dir})`,
    run: (args, input) =>
      spawn("npx", ["--no", "--", "typemark", ...args].map(quote), { input, cwd: dir, shell: windows }),
  };
}

function spawn(command, args, { input, cwd, shell = false }) {
  const result = spawnSync(command, args, {
    input: input ?? Buffer.alloc(0),
    cwd,
    shell,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`cannot run ${command}: ${result.error.message}`);
  if (result.status === null) throw new Error(`${command} ${args.join(" ")} ended by signal ${result.signal}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Every fixture the index names, with whether it runs with a file system, sorted by name. */
function fixtures() {
  const index = JSON.parse(readFileSync(path.join(conformanceDir, "index.json"), "utf8"));
  const dir = path.join(conformanceDir, ...index.root.split("/"));
  const names = new Set();
  for (const rule of Object.values(index.rules)) {
    for (const name of [...rule.valid, ...rule.invalid]) names.add(name);
  }
  const options = index.options ?? {};
  return [...names].sort().map((name) => {
    const expectedJson = readFileSync(path.join(dir, `${name}.json`));
    let expectedHtml = null;
    try {
      expectedHtml = readFileSync(path.join(dir, `${name}.html`));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return {
      name,
      input: path.join(dir, `${name}.tmd`),
      fileSystem: options[name]?.fileSystem !== false,
      expectedJson,
      expectedHtml,
      diagnostics: diagnosticsOf(expectedJson),
    };
  });
}

/**
 * The `diagnostics` member of a JSON output. Only that member is parsed: the
 * serialisation is fixed (spec 15.4), with `diagnostics` the last member of
 * the top-level object, after an LF and two spaces, which nothing inside the
 * tree can be because strings escape LF. Trees of deeply nested fixtures are
 * never parsed.
 */
function diagnosticsOf(json) {
  const text = json.toString("utf8");
  const key = '\n  "diagnostics": ';
  const start = text.indexOf(key);
  if (start < 0 || !text.endsWith("\n}\n")) throw new Error("expected JSON without a diagnostics member");
  return JSON.parse(text.slice(start + key.length, -3));
}

/** The feeds of a fixture: its path after some options, or its bytes on standard input. */
function feeds(fixture) {
  return fixture.fileSystem
    ? [{ how: "path", args: [fixture.input], label: fixture.input }]
    : [
        { how: "path, --no-file-system", args: ["--no-file-system", fixture.input], label: fixture.input },
        { how: "stdin", args: ["-"], label: "<stdin>", stdin: true },
      ];
}

/** Differences between standard error and the expected diagnostic lines. */
function stderrProblems(stderr, label, diagnostics) {
  const text = stderr.toString("utf8");
  const lines = text === "" ? [] : text.split("\n");
  if (lines.length > 0 && lines.pop() !== "") return ["stderr does not end with a line feed"];
  if (lines.length !== diagnostics.length) {
    return [`stderr has ${lines.length} lines for ${diagnostics.length} diagnostics: ${JSON.stringify(text)}`];
  }
  const problems = [];
  diagnostics.forEach((d, i) => {
    const line = lines[i];
    const prefix = `${label}:`;
    const position = line.startsWith(prefix) ? /^(\d+):(\d+): (.*)$/s.exec(line.slice(prefix.length)) : null;
    const expected = `${d.severity}: ${d.code}: ${d.message}`;
    if (!position || position[1] === "0" || position[2] === "0" || position[3] !== expected) {
      problems.push(`stderr line ${i + 1} is ${JSON.stringify(line)}, not ${JSON.stringify(`${label}:LINE:COLUMN: ${expected}`)}`);
    }
  });
  return problems;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const typemark = tool(options);

  const version = typemark.run(["--version"]);
  const reported = version.stdout.toString("utf8");
  console.log(`tool: ${typemark.name}`);
  console.log(`--version: ${JSON.stringify(reported)} (exit ${version.status})`);
  if (version.status !== 0 || !/^typemark \S+ \(spec \S+\)\n$/.test(reported)) {
    console.error("run-fixtures: --version does not print 'typemark VERSION (spec VERSION)'");
    process.exit(1);
  }
  if (options["expect-version"] !== undefined && !reported.startsWith(`typemark ${options["expect-version"]} `)) {
    console.error(`run-fixtures: expected tool version ${options["expect-version"]}`);
    process.exit(1);
  }

  const all = fixtures();
  let failures = 0;
  for (const command of COMMANDS) {
    const failed = new Map();
    const fail = (fixture, how, message) => {
      const list = failed.get(fixture.name) ?? [];
      list.push(`(${how}) ${message}`);
      failed.set(fixture.name, list);
    };
    for (const fixture of all) {
      const invalid = fixture.diagnostics.some((d) => d.severity === "error");
      if (invalid !== (fixture.expectedHtml === null)) {
        throw new Error(`${fixture.name}: an HTML file must exist exactly for a valid fixture`);
      }
      const status = invalid ? 1 : 0;
      for (const feed of feeds(fixture)) {
        const input = feed.stdin ? readFileSync(fixture.input) : undefined;
        const result = typemark.run([command, ...feed.args], input);
        if (result.status !== status) fail(fixture, feed.how, `exit ${result.status} instead of ${status}`);
        if (command === "json") {
          if (!result.stdout.equals(fixture.expectedJson)) fail(fixture, feed.how, "stdout differs from .json");
          if (result.stderr.length > 0) fail(fixture, feed.how, `unexpected stderr ${JSON.stringify(result.stderr.toString("utf8"))}`);
        } else {
          const expected = command === "html" ? (fixture.expectedHtml ?? Buffer.alloc(0)) : Buffer.alloc(0);
          if (!result.stdout.equals(expected)) {
            fail(fixture, feed.how, command === "html" ? "stdout differs from .html (or HTML for an invalid document)" : "check wrote to stdout");
          }
          for (const problem of stderrProblems(result.stderr, feed.label, fixture.diagnostics)) fail(fixture, feed.how, problem);
        }
      }
    }
    console.log(`${command}: ${all.length - failed.size} of ${all.length} fixtures match`);
    for (const [name, messages] of failed) {
      for (const message of messages) console.log(`  ${name}: ${message}`);
    }
    failures += failed.size;
  }
  if (failures > 0) {
    console.error(`run-fixtures: ${failures} failing fixtures, counted once per command`);
    process.exit(1);
  }
}

main();
