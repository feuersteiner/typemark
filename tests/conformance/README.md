# Conformance fixtures

Fixtures shared by every Typemark implementation layer: the core, the CLI, the WASM build, and the npm package. The format is specified in [spec/typemark.md section 18](../../spec/typemark.md#18-conformance-fixtures).

- `fixtures/NAME.tmd` is the input, byte for byte.
- `fixtures/NAME.json` is the exact JSON output: the tree and the diagnostics.
- `fixtures/NAME.html` is the exact HTML output. It exists only for valid fixtures.
- `fixtures/images/` and `fixtures/docs/` are files that fixtures reference.
- `index.json` maps every rule ID to its valid and invalid fixtures.

Each fixture is processed with its own directory as the reference root, with a file system unless `index.json` sets `"fileSystem": false` for it under `options` (spec section 18.2). Outputs must match the expected files byte for byte.

Check the fixtures and the spec files from the repository root:

```sh
npm ci --prefix spec/check && npm run check --prefix spec/check
```
