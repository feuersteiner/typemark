// Whether a destination is valid is the core's verdict, which reaches the
// renderer through the diagnostics. A tree that the core did not produce
// can have none, so the renderer also keeps a link's `href` or an image's
// `src` only when allowedDestination allows it. test/browser/updates.test.ts
// checks the same on the client, through the components and written straight
// into the DOM.

import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedDestination } from "@typemark/svelte";
import { checkDestinations, destinationTree } from "./destination-tree.ts";
import { DESTINATIONS } from "./destinations.ts";
import { canonical } from "./html-compare.ts";
import { renderHtml } from "./support.ts";

test("allowedDestination keeps exactly the destinations it should", () => {
  for (const [destination, link, image] of DESTINATIONS) {
    assert.equal(allowedDestination(destination, "link"), link, `link ${JSON.stringify(destination)}`);
    assert.equal(allowedDestination(destination, "image"), image, `image ${JSON.stringify(destination)}`);
  }
});

test("on the server, links and images keep only the allowed destinations, with their exact value", () => {
  checkDestinations(canonical(renderHtml(destinationTree())));
});
