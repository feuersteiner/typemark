#!/usr/bin/env node
// Prints the changelog entry of one version, the body of the release notes.
//
//   node .github/scripts/release-notes.mjs CHANGELOG.md 0.1.0
//
// The changelog follows Keep a Changelog 1.1.0: each release is a section
// headed `## [VERSION] - YYYY-MM-DD`, up to the next `## ` heading or the
// link definitions at the end. It fails, so that the release fails, when the
// version has no section, the section has no date or no content, or it has
// more than one section. Node.js 18 or later, no dependencies.

import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`release-notes: ${message}`);
  process.exit(1);
}

const [file, version, ...rest] = process.argv.slice(2);
if (file === undefined || version === undefined || rest.length > 0) {
  console.error("usage: release-notes.mjs CHANGELOG VERSION");
  process.exit(2);
}

const lines = readFileSync(file, "utf8").split(/\r?\n/);
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const heading = new RegExp(`^## \\[${escaped}\\](.*)$`);
const starts = lines.flatMap((line, i) => (heading.test(line) ? [i] : []));
if (starts.length === 0) fail(`${file} has no section for ${version}: add '## [${version}] - YYYY-MM-DD'`);
if (starts.length > 1) fail(`${file} has ${starts.length} sections for ${version}`);
const start = starts[0];
const suffix = heading.exec(lines[start])[1];
if (!/^ - \d{4}-\d{2}-\d{2}$/.test(suffix)) fail(`the heading of ${version} must be '## [${version}] - YYYY-MM-DD', not '${lines[start]}'`);

let end = lines.findIndex((line, i) => i > start && (line.startsWith("## ") || /^\[[^\]]+\]: /.test(line)));
if (end < 0) end = lines.length;
const body = lines.slice(start + 1, end).join("\n").trim();
if (body === "") fail(`the section for ${version} is empty`);
process.stdout.write(`${body}\n`);
