// The kinds of cold cases (see case.ts).

export type Path = "server" | "client" | "hydrate";

/**
 * How an override renders, and the levels it adds around what it renders
 * (the override component counts as one; elements in its template count
 * as none, since Svelte builds them from a template without recursing):
 * - "self" writes its element itself, around its children (1);
 * - "wrap" renders the default component (2), "element" puts a
 *   <typemark-override> element around it (2);
 * - "if", "each", "snippet" and "boundary" put an {#if}, an {#each}, a
 *   {@render} of a snippet or a <svelte:boundary> around it (3 each);
 * - "heavy" puts {#if}, {#each} and <svelte:boundary> around it (5).
 */
export type Shape = "self" | "wrap" | "element" | "if" | "each" | "snippet" | "boundary" | "heavy";

/** The levels each shape adds, as the `overrideLevels` it needs. */
export const SHAPE_LEVELS: Record<Shape, number> = { self: 1, wrap: 2, element: 2, if: 3, each: 3, snippet: 3, boundary: 3, heavy: 5 };

export interface ColdCase {
  readonly document: string;
  readonly path: Path;
  /** The overridden components. */
  readonly overrides: readonly string[];
  readonly shape: Shape;
  /** The `overrideLevels` prop, or undefined for the default. */
  readonly levels?: number;
  /** Development mode (development build and runtime) or production. */
  readonly env: "development" | "production";
  /** For "hydrate": the file holding the server HTML to hydrate. */
  readonly server?: string;
}

export interface ColdResult {
  readonly status: "ok" | "depth-error" | "wrong" | "crash";
  readonly detail: string;
  /** For a server case that rendered: the file holding its HTML, for the hydrate case. */
  readonly html?: string;
}
