# Typemark specification

**v0.1 draft; specification only.** Typemark adds properties, typed sections, and layout to Markdown. No parser, renderer, CLI, or LSP exists yet. **Must** and **must not** mark requirements.

Each operation has one spelling; alternatives are errors. Properties belong to their opening section and never inherit. Application profiles such as Open Doc own page formats (Letter/A4/A5), page geometry, export settings, and themes. Visual design belongs to renderers.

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
