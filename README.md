# Typemark

[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white)](https://discord.gg/BvNZXkmed2)

Markdown with native properties, typed sections, and layout declarations.

The specification is in [spec/typemark.md](spec/typemark.md), with its grammar, JSON tree schema, and diagnostic codes alongside it in [spec/](spec/). Conformance fixtures are in [tests/conformance](tests/conformance/README.md). The `typemark` command (`check`, `json`, `html`) is in [crates/typemark-cli](crates/typemark-cli/README.md).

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
