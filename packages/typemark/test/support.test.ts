// The tests' own position oracle follows the documented rule, with the cases
// of the Rust command's test of its positions.

import assert from "node:assert/strict";
import { test } from "node:test";

import { lineColumn } from "./support.js";

test("the position oracle follows the documented column rule", () => {
  const text = "a\r\nb\rc\nd\té\u{1f600}x";
  assert.deepEqual(lineColumn(text, 0), [1, 1]);
  assert.deepEqual(lineColumn(text, 1), [1, 2], "the CR of a CRLF");
  assert.deepEqual(lineColumn(text, 2), [1, 3], "the LF of a CRLF");
  assert.deepEqual(lineColumn(text, 3), [2, 1]);
  assert.deepEqual(lineColumn(text, 5), [3, 1], "after a lone CR");
  assert.deepEqual(lineColumn(text, 7), [4, 1], "after a lone LF");
  assert.deepEqual(lineColumn(text, 15), [4, 5]);
});
