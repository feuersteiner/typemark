# Releasing

How the Typemark tools and the specification are versioned, what to set up once, how to cut a release, and how to check it afterwards. The release itself is [`.github/workflows/release.yml`](.github/workflows/release.yml); only pushing a version tag starts it.

## Blockers before the first release

- **npm will probably refuse the name `typemark`.** The registry has no package `typemark`, but it has `type-mark` (2.0.0), and npm refuses new names that differ from an existing one only in punctuation. Ask npm support for the name or rename the package before tagging (details in One-time setup, item 1). If the first release is tagged anyway, the job that publishes to npm fails after the GitHub release and the crates are already out.
- **The ownership of the npm scope `@typemark` is unverified.** `@typemark/react` and `@typemark/svelte` can only be published by the owner of an npm organization named `typemark` (item 2).

## Versions

There are two independent versions.

| | Tool version | Specification version |
| --- | --- | --- |
| Covers | The crates `typemark`, `typemark-lsp`, `typemark-cli` (and `typemark-wasm`, which is not published), the npm packages `typemark`, `@typemark/react`, `@typemark/svelte` | `spec/typemark.md` with its normative files and the conformance fixtures |
| Form | [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), one version for all of them | `MAJOR.MINOR.PATCH[-label]`, defined in [spec section 1.4](spec/typemark.md#14-versions) |
| Stated in | Each `Cargo.toml` and `package.json`, the workspace dependencies, `Cargo.lock` and the `package-lock.json` files | The `**Version X.**` line at the top of `spec/typemark.md` |
| Tag | `vX.Y.Z` (or `vX.Y.Z-label` for a pre-release), which starts the release workflow | `spec-vX.Y.Z` when a specification version is published; it starts nothing |
| Recorded in | [CHANGELOG.md](CHANGELOG.md) | Each changelog entry says which specification version the release implements |

Every tool reports the specification version it implements:

- `typemark --version` and `npx typemark --version` print `typemark TOOL_VERSION (spec SPEC_VERSION)`, for example `typemark 0.1.0 (spec 1.0.0-draft)`. The two are compared byte for byte by the npm package's tests.
- `typemark::SPEC_VERSION` in the core crate and `SPEC_VERSION` exported by the npm package.

Tests fail unless `typemark::SPEC_VERSION` (`crates/typemark/tests/spec_version.rs`) and the npm `SPEC_VERSION` (`packages/typemark/test/package.test.ts`) equal the version `spec/typemark.md` states, so a change of the specification version changes those three places together. The tool versions follow the tools' own interfaces: implementing a specification version with a higher MAJOR changes what documents the tools accept, so it is a breaking tool release (a MINOR increase while the tools are at `0.x`, a MAJOR one after). The VS Code extension in `editors/vscode` is not published and is not part of a release.

## One-time setup

Done by the repository owner; nothing in the repository holds a credential.

1. **The npm name `typemark`.** On 2026-12-02 the registry had no package `typemark` (`npm view typemark` answered 404), but it has `type-mark` (version 2.0.0, last changed in 2022). npm refuses new package names that differ from an existing one only in punctuation, so publishing `typemark` will probably be refused as too similar to `type-mark`. Settle this before the first tag: ask npm support for the name, or rename the package (which changes `packages/typemark`, the converters' peer dependency and their tests).
2. **The npm scope `@typemark`.** `@typemark/react` and `@typemark/svelte` need an npm organization named `typemark` that you own. On 2026-12-02 the registry had no package in the scope; whether the organization exists could not be checked without logging in (npmjs.com answers 403 to an anonymous request for the organization page).
3. **The crates.io names.** On 2026-12-02 `https://crates.io/api/v1/crates/NAME` answered 404 for `typemark`, `typemark-lsp` and `typemark-cli`, so the names were free then. crates.io gives a name to whoever publishes it first.
4. **A `release` environment** (Settings, Environments, New environment, `release`). Under deployment branches and tags choose selected branches and tags and add the tag rule `v*`; add yourself as a required reviewer if each publication should wait for your approval. The two publishing jobs run in this environment.
5. **Who may create release tags.** Add a tag ruleset (Settings, Rules, Rulesets) for `v*` that restricts creation, update and deletion to you, so that only you can start a release.
6. **The first release's credentials.** Trusted publishing can only be set up for a crate or npm package that already exists, so the first release publishes with short-lived tokens that you delete afterwards:
   - crates.io: create an API token (Account settings, API tokens) with the `publish-new` and `publish-update` scopes, limited to crates matching `typemark*`, expiring within days. Add it to the `release` environment as the secret `CARGO_REGISTRY_TOKEN`.
   - npm: create a granular access token with read and write access to all packages (a package that does not exist yet cannot be selected on its own) and to the `typemark` organization, allowed to publish without an interactive second factor, expiring within days. Add it to the `release` environment as the secret `NPM_TOKEN`.
7. **Trusted publishing, after the first release.** Then remove both secrets and revoke both tokens.
   - crates.io, for each of `typemark`, `typemark-lsp` and `typemark-cli`: Settings, Trusted Publishing, add a GitHub publisher with owner `feuersteiner`, repository `typemark`, workflow `release.yml` and environment `release`. The workflow gets a token that lasts 30 minutes from `rust-lang/crates-io-auth-action`.
   - npm, for each of `typemark`, `@typemark/react` and `@typemark/svelte`: Settings, Trusted publisher, GitHub Actions, with the same owner, repository, workflow and environment. Then set publishing access to require two-factor authentication and disallow tokens.

   The workflow uses a token when the secret exists and trusted publishing otherwise, so no workflow change is needed between the two.
8. **Required checks.** Make the jobs of the CI workflow required for pull requests to `main`. Do not make the Fuzz workflow required: it runs only when the core or the fixtures change.

## Cutting a release

1. On a branch, set the new version everywhere it is stated, and check:

   ```sh
   # crates/{typemark,typemark-lsp,typemark-cli,typemark-wasm}/Cargo.toml: version, and the version of each path dependency
   # packages/{typemark,react,svelte}/package.json: version; the converters' peerDependencies.typemark: ^X.Y.Z
   cargo check --workspace                                         # updates Cargo.lock
   for p in typemark react svelte; do (cd packages/$p && npm install --package-lock-only); done
   node .github/scripts/check-versions.mjs X.Y.Z
   ```

2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and start a new empty `## [Unreleased]` above it. Check the notes the release will get with `node .github/scripts/release-notes.mjs CHANGELOG.md X.Y.Z`.
3. Open a pull request, wait for CI on all three systems, and merge it into `main`.
4. Tag the merge commit and push the tag:

   ```sh
   git switch main && git pull
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

5. Follow the Release workflow in the Actions tab, and approve the `release` environment if you made it require a reviewer.

The workflow refuses to go on if the tag differs from any published manifest's version, if the tagged commit is not on `main`, or if `CHANGELOG.md` has no dated entry for the version. It then runs the whole CI workflow on the tagged commit, builds the binaries and the npm tarballs, creates the GitHub release, publishes the crates (`typemark`, then `typemark-lsp`, then `typemark-cli`) and the npm packages (`typemark`, then `@typemark/react` and `@typemark/svelte`), and verifies the result. A version with a pre-release label becomes a GitHub pre-release and is published to npm under the `next` tag instead of `latest`.

If a job fails, fix the cause and re-run the failed jobs: a release that exists and versions already on crates.io or npm are skipped. Never move or reuse a tag once anything was published from it; publish a new patch version instead.

## Prebuilt binaries

Each GitHub release has the `typemark` binary for these targets, each archive holding `typemark` (`typemark.exe` on Windows), `LICENSE` and the command's `README.md`, and `SHA256SUMS` for all of them:

| Archive | Built on | Runs every fixture before release |
| --- | --- | --- |
| `typemark-vX.Y.Z-x86_64-unknown-linux-musl.tar.gz` | `ubuntu-latest` | yes |
| `typemark-vX.Y.Z-aarch64-unknown-linux-musl.tar.gz` | `ubuntu-24.04-arm` | yes |
| `typemark-vX.Y.Z-x86_64-apple-darwin.tar.gz` | `macos-latest` (Apple silicon, cross-compiled) | no |
| `typemark-vX.Y.Z-aarch64-apple-darwin.tar.gz` | `macos-latest` | yes |
| `typemark-vX.Y.Z-x86_64-pc-windows-msvc.zip` | `windows-latest` | yes |

The Linux binaries are linked statically against musl, so they run on any distribution regardless of its C library version.

## Checking a release

The workflow's last jobs install the release as a user would on Linux (x86-64 and ARM), macOS and Windows: the prebuilt binary from the GitHub release (after checking it against `SHA256SUMS`), `cargo install typemark-cli --version =X.Y.Z --locked`, and `npm install typemark@X.Y.Z`. Each runs every fixture of `tests/conformance/index.json` through `typemark check`, `json` and `html` (and through `npx typemark` for the npm package), comparing standard output byte for byte and the exit status with the expected files, and `--no-file-system` and standard input for the fixtures without a file system. The release is done when all four pass.

To look yourself: the release page lists six assets; `crates.io/crates/typemark-cli` and `npmjs.com/package/typemark` show version X.Y.Z, the npm page with a provenance statement that links to the workflow run.

## Dry runs

Pull-request CI already packages the crates, packs the npm packages and installs the packed `typemark` package to run every fixture through it, so packaging problems show up before a tag. The same by hand, from the repository root:

```sh
node .github/scripts/check-versions.mjs                      # the published manifests share one version
cargo package -p typemark -p typemark-lsp -p typemark-cli --locked   # each crate as crates.io would receive and build it

cargo fetch --locked                                         # the npm package's builds are --offline
cargo build --release -p typemark-cli --locked
node .github/scripts/run-fixtures.mjs --bin target/release/typemark

(cd packages/typemark && npm ci && npm run build && npm pack --pack-destination /tmp/typemark-pack)
mkdir -p /tmp/typemark-project && cd /tmp/typemark-project && npm init --yes && npm install /tmp/typemark-pack/typemark-X.Y.Z.tgz && cd -
node .github/scripts/run-fixtures.mjs --npx /tmp/typemark-project

(cd packages/react && npm ci && npm run build && npm pack --dry-run)
(cd packages/svelte && npm ci && npm run build && npm pack --dry-run)
```

`run-fixtures.mjs` needs only Node.js 18 or later. It contains no Typemark parsing: it compares outputs with the fixture files, and checks each diagnostic line of standard error against the code, severity and message in the expected JSON.
