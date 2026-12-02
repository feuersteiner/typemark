// The HTML comparison (html-compare.ts) forgets only what its named rules
// allow: for each rule, a variant that differs only in that way passes and
// names the rule, and the nearest real difference fails. Any change to a
// fixture's elements, classes, attributes, text or whitespace fails.

import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { compareNodes, type Rule } from "./html-compare.ts";
import { assertSameHtml, validFixtures } from "./support.ts";

const expected =
  '<article class="typemark-document">\n<section class="typemark-section">\n<h1 class="typemark-heading">It\'s <em class="typemark-italic">a</em> <a class="typemark-link" href="b.tmd" title="T &quot;x&quot;">b</a></h1>\n' +
  '<ul class="typemark-list">\n<li class="typemark-list-item"><input class="typemark-task" type="checkbox" checked="" disabled="" /> x<img class="typemark-image" src="i.png" alt="" width="2" /></li>\n</ul>\n' +
  '<pre class="typemark-code-block"><code class="typemark-code-block-content">\n  x &lt;y&gt; &quot;z&quot;\n</code></pre>\n</section>\n</article>\n';

/** The same document as Svelte writes it, without its hydration comments. */
const svelte = expected.replaceAll(" />", "/>").replace('&gt; &quot;z&quot;', '> "z"');

function passes(actual: string, rules: Rule[]): void {
  assert.deepEqual([...assertSameHtml(actual, expected, actual)].sort(), [...rules].sort());
}

function fails(actual: string, what: string): void {
  assert.throws(() => assertSameHtml(actual, expected, what, { model: false }), assert.AssertionError, what);
}

function edit(html: string, from: string, to: string): string {
  assert.ok(html.includes(from), from);
  return html.replace(from, to);
}

test("HTML that Svelte writes exactly as the spec does needs no rule", () => {
  const plain = '<article class="typemark-document">\n<p class="typemark-paragraph">a <em class="typemark-italic">b</em> &amp; &lt;c</p>\n</article>\n';
  assert.deepEqual([...assertSameHtml(plain, plain)], []);
});

test("the comparison checks its model of Svelte's serializer", () => {
  assert.throws(() => assertSameHtml(expected, expected), /the model of Svelte's serializer/);
});

test("Svelte's serialization of the same document needs exactly escaping and void-syntax", () => {
  passes(svelte, ["escaping", "void-syntax"]);
});

test("escaping: a character escaped differently passes; escaped markup is not markup", () => {
  fails(edit(svelte, 'x &lt;y> "z"', 'x <y> "z"'), "an escaped tag is text, not an element");
  fails(edit(svelte, 'x &lt;y> "z"', 'x &amp;lt;y> "z"'), "an escaped reference is text, not the character");
  fails(edit(svelte, 'title="T &quot;x&quot;"', 'title="T x"'), "another attribute value");
});

test("void-syntax: /> on a void element passes; /> does not close any other element", () => {
  fails(edit(svelte, '<em class="typemark-italic">a</em>', '<em class="typemark-italic"/>a'), "a self-closed em still contains what follows");
  fails(edit(svelte, 'width="2"/>', 'width="2"/>\n'), "a newline after the void element");
});

test("attribute-order: the same attributes in another order pass; swapped values fail", () => {
  passes(edit(svelte, 'checked="" disabled=""', 'disabled="" checked=""'), ["escaping", "void-syntax", "attribute-order"]);
  fails(edit(svelte, 'type="checkbox" checked="" disabled=""', 'type="" checked="checkbox" disabled=""'), "values moved between attributes");
  fails(edit(svelte, 'class="typemark-task"', 'class="typemark-other" class="typemark-task"'), "a duplicate attribute: the parser keeps the first");
});

test("comments: Svelte's hydration comments pass and join the text around them; text or elements inside a comment are not there", () => {
  passes(`<!--[-->${edit(svelte, "<em", "<!--[0--><em").replace("</em>", "</em><!--]-->")}<!--]-->`, ["comments", "escaping", "void-syntax"]);
  passes(edit(svelte, "It's ", "It<!---->'s<!----> "), ["comments", "text-split", "escaping", "void-syntax"]);
  fails(edit(svelte, "It's", "It<!--'s-->"), "text in a comment");
  fails(edit(svelte, '<em class="typemark-italic">a</em>', '<!--<em class="typemark-italic">a</em>-->'), "an element in a comment");
});

test("text-split: text split across a comment passes; text moved across an element boundary fails", () => {
  fails(edit(svelte, 'It\'s <em class="typemark-italic">a</em>', 'It\'s<em class="typemark-italic"> a</em>'), "a space moved into the element");
  fails(edit(svelte, '<em class="typemark-italic">a</em> <a', '<em class="typemark-italic">a</em><a'), "a whitespace-only text node removed");
});

test("empty-text: only text nodes with no text are dropped from a DOM; whitespace-only text nodes count", () => {
  const dom = new JSDOM("");
  const build = (extra: string | null) => {
    const container = dom.window.document.createElement("div");
    container.innerHTML = expected;
    const em = container.querySelector("em");
    if (extra !== null && em) em.parentNode?.insertBefore(dom.window.document.createTextNode(extra), em);
    return container.childNodes;
  };
  assert.deepEqual([...compareNodes(build(""), expected)], ["empty-text"]);
  assert.throws(() => compareNodes(build(" "), expected), assert.AssertionError, "a space");
  assert.throws(() => compareNodes(build("\n"), expected), assert.AssertionError, "a newline");
});

test("image-preloads is not a rule for Svelte: a leading link fails", () => {
  fails(`<link rel="preload" as="image" href="i.png"/>${svelte}`, "an image preload");
});

test("different elements, classes, attributes and structure fail", () => {
  fails(edit(svelte, '<em class="typemark-italic">a</em>', '<i class="typemark-italic">a</i>'), "element name");
  fails(edit(svelte, '<h1 class="typemark-heading">', '<h2 class="typemark-heading">').replace("</h1>", "</h2>"), "heading level");
  fails(edit(svelte, "<em", '<span class="typemark-x"></span><em'), "extra element");
  fails(edit(svelte, '<img class="typemark-image" src="i.png" alt="" width="2"/>', ""), "missing element");
  fails(edit(svelte, 'class="typemark-italic"', 'class="typemark-bold"'), "class value");
  fails(edit(svelte, 'class="typemark-italic"', 'class="typemark-italic typemark-bold"'), "extra class");
  fails(edit(svelte, ' class="typemark-italic"', ""), "missing class");
  fails(edit(svelte, 'href="b.tmd"', 'href="c.tmd"'), "attribute value");
  fails(edit(svelte, ' title="T &quot;x&quot;"', ""), "missing attribute");
  fails(edit(svelte, 'href="b.tmd"', 'href="b.tmd" style="color: red"'), "extra attribute");
  fails(edit(svelte, ' checked=""', ""), "missing boolean attribute");
  fails(edit(svelte, 'width="2"', 'height="2"'), "attribute name");
  fails(edit(svelte, '<em class="typemark-italic">a</em> <a', '<a').replace("b</a></h1>", 'b</a> <em class="typemark-italic">a</em></h1>'), "sibling order");
  fails(edit(svelte, '<em class="typemark-italic">a</em> <a class="typemark-link" href="b.tmd" title="T &quot;x&quot;">b</a>', '<em class="typemark-italic">a <a class="typemark-link" href="b.tmd" title="T &quot;x&quot;">b</a></em>'), "nesting");
});

test("different text and whitespace fail, in text, between blocks and in code", () => {
  fails(edit(svelte, "It's", "Its"), "character");
  fails(edit(svelte, "> x<", ">  x<"), "added space");
  fails(edit(svelte, "</h1>\n<ul", "</h1><ul"), "removed newline between blocks");
  fails(edit(svelte, "</h1>\n<ul", "</h1> <ul"), "newline between blocks replaced by a space");
  fails(edit(svelte, "</article>\n", "</article>\n\n"), "added newline");
  fails(edit(svelte, "content\">\n  x", "content\">  x"), "removed leading newline of code");
  fails(edit(svelte, "\n  x &lt;", "\n x &lt;"), "removed space of code");
  fails(edit(svelte, '"z"\n</code>', '"z"</code>'), "removed trailing newline of code");
});

test("removing or changing any one line feed of any valid fixture's HTML fails", (t) => {
  let changes = 0;
  for (const fixture of validFixtures) {
    const html = fixture.html ?? "";
    for (let i = html.indexOf("\n"); i !== -1; i = html.indexOf("\n", i + 1)) {
      for (const changed of [html.slice(0, i) + html.slice(i + 1), `${html.slice(0, i)} ${html.slice(i + 1)}`]) {
        changes += 1;
        assert.throws(() => assertSameHtml(changed, html, fixture.name, { model: false }), assert.AssertionError, `${fixture.name} at ${i}`);
      }
    }
  }
  t.diagnostic(`${changes} single line feed changes, all detected`);
});

test("a change to any valid fixture's elements or classes fails", () => {
  for (const fixture of validFixtures) {
    const html = fixture.html ?? "";
    for (const changed of [html.replace("typemark-section", "typemark-sectio"), html.replace("<h", "<b><h").replace("</article>", "</b></article>"), `${html} `]) {
      assert.notEqual(changed, html, fixture.name);
      assert.throws(() => assertSameHtml(changed, html, fixture.name, { model: false }), assert.AssertionError, fixture.name);
    }
  }
});
