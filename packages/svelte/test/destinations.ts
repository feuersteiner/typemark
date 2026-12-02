// Destinations for the scheme allow-list (allowedDestination in mapping.ts):
// known ways of making a browser run a URL as script, and destinations that
// must stay. Each entry is the destination, whether a link keeps it as its
// `href`, and whether an image keeps it as its `src`. This file is the same
// in packages/react/test and packages/svelte/test, and a test there checks
// it.

export const DESTINATIONS: readonly [string, boolean, boolean][] = [
  // Kept: REF-1's schemes, and relative paths.
  ["https://example.com/a?b=c#d", true, true],
  ["HTTPS://EXAMPLE.COM/", true, true],
  ["mailto:someone@example.com", true, false],
  ["MailTo:someone@example.com", true, false],
  ["docs/a.tmd", true, true],
  ["images/photo%20one.png", true, true],
  ["a.tmd#part", true, true],
  ["./a:b.tmd", true, true],
  ["#top", true, true],
  // Kept as inert relative paths: there is no scheme before the first
  // character that cannot be in one.
  ["javascript%3Aalert(1)", true, true],
  ["javascript&colon;alert(1)", true, true],
  ["java%09script:alert(1)", true, true],
  // Left out: other schemes, in any case.
  ["javascript:alert(1)", false, false],
  ["JaVaScRiPt:alert(1)", false, false],
  ["vbscript:msgbox(1)", false, false],
  ["data:image/png;base64,AAAA", false, false],
  ["data:text/html;base64,PHNjcmlwdD4=", false, false],
  ["blob:https://example.com/0f1e2d3c", false, false],
  ["file:///etc/passwd", false, false],
  ["http://example.com/", false, false],
  ["ftp://example.com/", false, false],
  ["a:b", false, false],
  // Left out: whitespace, control characters or DEL anywhere, which browsers
  // strip from the start or the end, or remove from inside a scheme.
  [" javascript:alert(1)", false, false],
  ["\tjavascript:alert(1)", false, false],
  ["\njavascript:alert(1)", false, false],
  ["\u0001javascript:alert(1)", false, false],
  ["\u0000javascript:alert(1)", false, false],
  ["\u007fjavascript:alert(1)", false, false],
  ["java\tscript:alert(1)", false, false],
  ["java\nscript:alert(1)", false, false],
  ["java\rscript:alert(1)", false, false],
  ["javascript:alert(1) ", false, false],
  [" data:image/png,x", false, false],
  ["https://example.com/a b", false, false],
  ["docs/a b.tmd", false, false],
  ["\u0000", false, false],
  ["", false, false],
  // Left out: non-ASCII characters, including look-alikes of `:` and
  // invisible ones.
  ["javascript：alert(1)", false, false],
  ["javascript﹕alert(1)", false, false],
  ["java­script:alert(1)", false, false],
  ["java​script:alert(1)", false, false],
  ["https://example.com/é", false, false],
  // Left out: network paths, absolute paths and backslashes, which some
  // browsers read as slashes.
  ["//evil.example/x", false, false],
  ["/absolute/path", false, false],
  ["\\\\evil.example\\x", false, false],
  ["https:\\\\evil.example", false, false],
  ["a\\b", false, false],
  // Left out: characters that could end an attribute value or start markup.
  ['https://example.com/"onmouseover="x', false, false],
  ["https://example.com/<b>", false, false],
];
