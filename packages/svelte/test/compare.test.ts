// The HTML comparison forgets only serialization details: it fails on any
// difference in elements, classes, attributes, text, or structure.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSameHtml, validFixtures } from "./support.ts";

const expected =
  '<article class="typemark-document">\n<section class="typemark-section">\n<h1 class="typemark-heading">It\'s <em class="typemark-italic">a</em> <a class="typemark-link" href="b.tmd" title="T">b</a></h1>\n' +
  '<ul class="typemark-list">\n<li class="typemark-list-item"><input class="typemark-task" type="checkbox" checked="" disabled="" /> x<img class="typemark-image" src="i.png" alt="" width="2" /></li>\n</ul>\n</section>\n</article>\n';

function fails(actual: string, what: string): void {
  assert.throws(() => assertSameHtml(actual, expected), assert.AssertionError, what);
}

function edit(from: string, to: string): string {
  assert.ok(expected.includes(from), from);
  return expected.replace(from, to);
}

test("identical HTML compares byte for byte", () => {
  assert.equal(assertSameHtml(expected, expected), "bytes");
});

test("serialization differences compare equal after normalization", () => {
  const variants = [
    edit("It's", "It&#39;s"),
    edit(">b</a>", ">&#x62;</a>"),
    edit('alt="" width="2" />', 'alt="" width="2"/>'),
    edit('checked="" disabled=""', 'disabled="" checked=""'),
    edit("<em", "<!--[--><em").replace("</em>", "</em><!--]-->"),
    edit("It's ", "It<!---->'s<!----> "),
    `<!--[-->${expected}<!--]-->`,
  ];
  for (const variant of variants) assert.equal(assertSameHtml(variant, expected), "canonical", variant);
});

test("a different element fails", () => {
  fails(edit('<em class="typemark-italic">a</em>', '<i class="typemark-italic">a</i>'), "element name");
  fails(edit('<h1 class="typemark-heading">', '<h2 class="typemark-heading">').replace("</h1>", "</h2>"), "heading level");
  fails(edit("<em", '<span class="typemark-x"></span><em'), "extra element");
  fails(edit('<img class="typemark-image" src="i.png" alt="" width="2" />', ""), "missing element");
});

test("a different class fails", () => {
  fails(edit('class="typemark-italic"', 'class="typemark-bold"'), "class value");
  fails(edit('class="typemark-italic"', 'class="typemark-italic typemark-bold"'), "extra class");
  fails(edit(' class="typemark-italic"', ""), "missing class");
});

test("a different attribute fails", () => {
  fails(edit('href="b.tmd"', 'href="c.tmd"'), "attribute value");
  fails(edit(' title="T"', ""), "missing attribute");
  fails(edit('title="T"', 'title="T" style="color: red"'), "extra attribute");
  fails(edit(' checked=""', ""), "missing boolean attribute");
  fails(edit('width="2"', 'height="2"'), "attribute name");
});

test("different text fails", () => {
  fails(edit("It's", "Its"), "character");
  fails(edit("> x<", ">  x<"), "added space");
  fails(edit("</h1>\n<ul", "</h1><ul"), "removed newline");
  fails(edit("</article>\n", "</article>\n\n"), "added newline");
  fails(edit("It's", "It&amp;#x27;s"), "escaped markup is text, not a character reference");
});

test("a different structure fails", () => {
  fails(edit('<em class="typemark-italic">a</em> <a class="typemark-link" href="b.tmd" title="T">b</a>', '<a class="typemark-link" href="b.tmd" title="T">b</a> <em class="typemark-italic">a</em>'), "sibling order");
  fails(edit('<em class="typemark-italic">a</em> <a class="typemark-link" href="b.tmd" title="T">b</a>', '<em class="typemark-italic">a <a class="typemark-link" href="b.tmd" title="T">b</a></em>'), "nesting");
  fails(edit("</li>\n</ul>\n</section>", "</li>\n</ul>\n</section>\n<section class=\"typemark-section\"></section>"), "extra section");
});

test("text inside a comment is not text", () => {
  fails(edit("It's", "It<!--'s-->"), "text in a comment");
  fails(edit('<em class="typemark-italic">a</em>', '<!--<em class="typemark-italic">a</em>-->'), "an element in a comment");
});

test("a change to any valid fixture's HTML fails", () => {
  for (const fixture of validFixtures) {
    const html = fixture.html ?? "";
    for (const changed of [html.replace("typemark-section", "typemark-sectio"), html.replace("<h", "<b><h").replace("</article>", "</b></article>"), html.replace("\n", ""), `${html} `]) {
      assert.notEqual(changed, html, fixture.name);
      assert.throws(() => assertSameHtml(changed, html), assert.AssertionError, fixture.name);
    }
  }
});
