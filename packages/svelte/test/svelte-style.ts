// Svelte's server serializer, for the comparison of rendered HTML
// (html-compare.ts).

import type { Framework } from "./html-compare.ts";

/** Svelte's server serializer: `&` and `<` escaped in text, `&`, `"` and `<` in attributes, void elements ending with `/>`. */
const escape = (pattern: RegExp) => (value: string) => value.replace(pattern, (c) => ({ "&": "&amp;", "<": "&lt;", '"': "&quot;" })[c] ?? c);
export const svelte: Framework = { style: { name: "Svelte", text: escape(/[&<]/g), attribute: escape(/[&"<]/g), voidEnd: "/>" }, imagePreloads: false };
