// How deeply each of Svelte's renderers can nest a document, as renderDepth
// in mapping.ts measures it (elements, plus OVERRIDE_LEVELS per override).
// Svelte's renderers recurse per block and per component, and throw a
// RangeError part way when they run out of stack. The figures were measured
// with the default stack of Node.js 22, in a fresh process (where each level
// takes the most stack), with the components compiled in development mode
// and Svelte's development runtime; the limits keep a margin below them, and
// the cold tests render at each limit and past it, in fresh processes. The
// deepest document the core produces measures 141.

/**
 * Client rendering (`mount`, `hydrate`) with the components: a chain of
 * block quotes first failed at a depth of 113. A deeper document with no
 * overrides is written into the DOM directly (dom.ts), up to
 * DIRECT_DEPTH_LIMIT; one with overrides is refused.
 */
export const CLIENT_DEPTH_LIMIT = 90;

/** Client rendering written into the DOM directly (dom.ts), for documents without overrides. */
export const DIRECT_DEPTH_LIMIT = 400;

/** Server rendering (`svelte/server`): a chain of block quotes first failed at a depth of 601. */
export const SERVER_DEPTH_LIMIT = 450;
