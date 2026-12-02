# Typemark

[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white)](https://discord.gg/BvNZXkmed2)

Markdown with native properties, typed sections, and layout declarations.

The specification is in [spec/typemark.md](spec/typemark.md), with its grammar, JSON tree schema, and diagnostic codes alongside it in [spec/](spec/). Conformance fixtures are in [tests/conformance](tests/conformance/README.md). The `typemark` command (`check`, `json`, `html`, `lsp`) is in [crates/typemark-cli](crates/typemark-cli/README.md), the language server behind `typemark lsp` in [crates/typemark-lsp](crates/typemark-lsp/README.md), the VS Code extension in [editors/vscode](editors/vscode/README.md), the npm package (typed tree, WebAssembly build of the core, `npx typemark`) in [packages/typemark](packages/typemark/README.md), and the converters that render the typed tree as React and Svelte components in [packages/react](packages/react/README.md) and [packages/svelte](packages/svelte/README.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md), and [RELEASING.md](RELEASING.md) describes how the tools and the specification are versioned and released.

```md
# Project plan
@author: Alice

## Projects
@items: card
@card: title(text) thumb(image) desc(markdown) slug(text kebab unique)
@layout: grid(2, 1)

### Weather app
@slug: weather-app
@thumb: ![Weather preview](images/weather.webp)

Local forecasts with hourly updates.

### Notes app
@slug: notes-app
@thumb: ![Notes preview](images/notes.webp)

A quiet place to collect ideas.
```
