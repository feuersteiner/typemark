// How deeply each of Svelte's renderers can nest a document, as renderDepth
// in mapping.ts measures it (elements, plus overrideLevels for each
// overridden node). Svelte's renderers recurse per component and per block,
// and throw a RangeError part way when they run out of stack. Measured with
// the default stack of Node.js 22, in fresh processes (where each level
// takes the most stack), with the components compiled in development mode
// and Svelte's development runtime (production takes less stack): the
// limits keep a margin of about a quarter or more below the first failure,
// and the cold tests render at each limit and past it. The deepest document
// the core produces measures 141.

/**
 * Client rendering (`mount`, `hydrate`) with the components. A chain of
 * block quotes first failed at a depth of 113, and each kind of level an
 * override can add (a component, `{#if}`, `{#each}`, `{@render}`,
 * `<svelte:boundary>`) cost at most 0.6 of a block quote level. A deeper
 * document with no overrides is written into the DOM directly (dom.ts), up
 * to DIRECT_DEPTH_LIMIT; one with overrides is refused.
 */
export const CLIENT_DEPTH_LIMIT = 80;

/** Client rendering written into the DOM directly (dom.ts), for documents without overrides. */
export const DIRECT_DEPTH_LIMIT = 400;

/**
 * Server rendering (`svelte/server`). A chain of block quotes first failed at
 * a depth of 924, and each kind of level an override can add cost at most one
 * block quote level.
 */
export const SERVER_DEPTH_LIMIT = 450;
