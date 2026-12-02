// What the renderer's components share: the overrides and the rejected
// destinations of the document being rendered.

import { getContext, setContext, type Component } from "svelte";
import { defaultComponents } from "./defaults.js";
import type { ComponentName, ComponentProps, Overrides } from "./types.js";

export interface RenderContext {
  readonly components: Overrides;
  readonly rejected: ReadonlySet<string>;
}

const key = Symbol("typemark");

export function setRenderContext(context: RenderContext): void {
  setContext(key, context);
}

export function getRenderContext(): RenderContext {
  return getContext<RenderContext>(key);
}

/** The component to render `name` with: the override if there is one, and the default otherwise. */
export function pick<K extends ComponentName>(context: RenderContext, name: K): Component<ComponentProps[K]> {
  return (context.components[name] ?? defaultComponents[name]) as Component<ComponentProps[K]>;
}
