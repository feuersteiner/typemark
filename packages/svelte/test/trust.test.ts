// Whether a destination is valid is the core's verdict, which reaches the
// renderer through the diagnostics. A tree that the core did not produce
// can have none, so the renderer also keeps every link and image whose
// destination has a scheme that REF-1 does not allow from becoming a live
// `href` or `src`. test/browser/client.test.ts checks the same on the
// client, through the components and written straight into the DOM.

import { test } from "node:test";
import { canonical } from "./html-compare.ts";
import { renderHtml } from "./support.ts";
import { checkDestinations, hostileTree } from "./trust-tree.ts";

test("a tree with no diagnostics links only to destinations whose scheme REF-1 allows, on the server", () => {
  checkDestinations(canonical(renderHtml(hostileTree())));
});
