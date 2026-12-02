// React's server serializer, for the comparison of rendered HTML
// (html-compare.ts): `&`, `<`, `>`, `"` and `'` escaped in text and
// attributes, void elements ending with `/>`, and image preloads first.

import type { Framework } from "./html-compare.js";

const reactEscape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c] ?? c);

export const react: Framework = { style: { name: "React", text: reactEscape, attribute: reactEscape, voidEnd: "/>" }, imagePreloads: true };
