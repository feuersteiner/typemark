// The kinds of cold cases (see case.ts).

export type Path = "server-static" | "server-string" | "server-stream" | "server-pipe" | "client" | "hydrate";

/**
 * How an override renders, and the levels it adds around what it renders
 * (the override counts as one):
 * - "direct" calls the default component as a function (1);
 * - "wrap" renders the default component (2); "memo", "forwardRef" and
 *   "hook" do the same through memo, forwardRef or a component with state (2);
 * - "marker" puts a <typemark-override> element around the default
 *   component (3), "fragment" a fragment, "passthrough" a component that
 *   renders its children, "provider" a context provider, "suspense" a
 *   Suspense boundary (3 each);
 * - "fragments2" puts two fragments around it (4), "markers2" two elements (4);
 * - "markers4" puts four elements around it (6).
 */
export type Shape = "direct" | "wrap" | "memo" | "forwardRef" | "hook" | "marker" | "fragment" | "passthrough" | "provider" | "suspense" | "fragments2" | "markers2" | "markers4";

/** The levels each shape adds, as the `overrideLevels` it needs. */
export const SHAPE_LEVELS: Record<Shape, number> = { direct: 1, wrap: 2, memo: 2, forwardRef: 2, hook: 2, marker: 3, fragment: 3, passthrough: 3, provider: 3, suspense: 3, fragments2: 4, markers2: 4, markers4: 6 };

export interface ColdCase {
  readonly document: string;
  readonly path: Path;
  /** The overridden components. */
  readonly overrides: readonly string[];
  readonly shape: Shape;
  /** The `overrideLevels` prop, or undefined for the default. */
  readonly levels?: number;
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
