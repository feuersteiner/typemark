# Changelog

All notable changes to the Typemark tools are recorded here. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the tools follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

The crates (`typemark`, `typemark-lsp`, `typemark-cli`) and the npm packages (`typemark`, `@typemark/react`, `@typemark/svelte`) are released together under one version, tagged `vX.Y.Z`. The specification has its own version (see [RELEASING.md](RELEASING.md#versions)); each release names the specification version it implements.

Each release is a section `## [X.Y.Z] - YYYY-MM-DD` with the subsections `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` and `Security` as needed. The release workflow publishes the section of the tagged version as the GitHub release notes and fails if there is none. Changes not released yet go under `## [Unreleased]`.

## [Unreleased]

Implements the Typemark specification 1.0.0-draft.

### Added

- The specification (`spec/typemark.md`) with its ABNF grammar, JSON tree schema, diagnostic codes and rule index, a consistency check (`spec/check`), and conformance fixtures with a valid and an invalid fixture for every rule (`tests/conformance`).
- `typemark` crate: the hand-written parser and validator, with a source range on every node, error recovery, and the JSON and HTML output; fuzz targets for parsing and reference checking.
- `typemark-cli` crate: the `typemark` command with `check`, `json`, `html` and `lsp`; exit status 0 for a valid document, 1 for validation errors, 2 for usage or I/O errors.
- `typemark-lsp` crate: the language server behind `typemark lsp`, with diagnostics, completion and quick fixes.
- VS Code extension for `.tmd` files (`editors/vscode`), a client for `typemark lsp`. It is not published.
- `typemark` npm package: TypeScript declarations of the JSON tree, the core compiled to WebAssembly, `parse`, `parseFile`, `html`, `htmlFile` and `isValid`, and `npx typemark`.
- `@typemark/react` and `@typemark/svelte`: render a parsed document as React or Svelte components, with an override per component.
- The version of the specification each tool implements: `typemark::SPEC_VERSION`, `SPEC_VERSION` in the npm package, and `typemark --version`, which prints `typemark X.Y.Z (spec VERSION)`.
- Continuous integration on Linux, macOS and Windows for every pull request, a bounded fuzzing run, and a release workflow, started only by a version tag, that builds prebuilt binaries, publishes the crates and npm packages, and installs the release on Linux, macOS and Windows to run every fixture through it.
