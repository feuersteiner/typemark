# Conformance fixtures

Fixtures shared by every Typemark implementation layer: the core, the CLI, the WASM build, and the npm package. The format is specified in [spec/typemark.md section 18](../../spec/typemark.md#18-conformance-fixtures).

- `fixtures/NAME.tmd` is the input, byte for byte.
- `fixtures/NAME.json` is the exact JSON output: the tree and the diagnostics.
- `fixtures/NAME.html` is the exact HTML output. It exists exactly when the fixture is valid, which means it has no error-severity diagnostic; warnings alone do not make a fixture invalid.
- `fixtures/images/` and `fixtures/docs/` are files that fixtures reference.
- `index.json` maps every ID in `spec/rules.json` to its valid and invalid fixtures. Every ID has at least one of each:
  - a valid fixture has no diagnostics at all;
  - an invalid fixture for a rule has a diagnostic with one of the rule's codes;
  - an invalid fixture for a definition has an error from any rule and contains the definition's construct (the `construct` member in `spec/rules.json`), so it pins that construct under error recovery.

Each fixture is processed with its own directory as the reference root, with a file system unless `index.json` sets `"fileSystem": false` for it under `options` (spec section 18.2). Outputs must match the expected files byte for byte.

Check the fixtures and the spec files from the repository root:

```sh
npm ci --prefix spec/check && npm run check --prefix spec/check
```
