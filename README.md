# Typemark

Markdown with native properties, typed sections, and layout declarations.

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
