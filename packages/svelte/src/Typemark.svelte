<script lang="ts" generics="C extends Overrides = Overrides">
  // Renders a `Typemark` object: the HTML of spec section 17, with any
  // component replaced by `components`. A document with errors renders
  // nothing unless `renderInvalid` is set.
  //
  // The renderer looks the components up once (see RenderBlocks.svelte), so
  // it is created again, inside {#key}, when `components` changes. A new
  // `typemark` updates the rendering in place.
  //
  // Before rendering, the document's nesting is measured (renderDepth) and
  // compared with what the renderer can build (limits.ts). On the client, a
  // document deeper than CLIENT_DEPTH_LIMIT with no overrides is written into
  // the DOM directly (dom.ts), up to DIRECT_DEPTH_LIMIT; otherwise a document
  // deeper than the limit throws a TypemarkDepthError before anything is
  // rendered.
  import { pick, setRenderContext } from "./context.js";
  import { defaultComponents } from "./defaults.js";
  import { fillDocument } from "./dom.js";
  import { CLIENT_DEPTH_LIMIT, DIRECT_DEPTH_LIMIT, SERVER_DEPTH_LIMIT } from "./limits.js";
  import { checkOverrideLevels, hasErrors, NEWLINE, OVERRIDE_LEVELS, rejectedDestinations, renderDepth, TypemarkDepthError } from "./mapping.js";
  import { BROWSER } from "#environment";
  import RenderBlocks from "./render/RenderBlocks.svelte";
  import type { ComponentName, Overrides, TypemarkProps } from "./types.js";

  let { typemark, components, renderInvalid = false, overrideLevels = OVERRIDE_LEVELS }: TypemarkProps<C> = $props();

  const rejected = $derived(rejectedDestinations(typemark));
  const context = {
    get components(): Overrides {
      return components ?? {};
    },
    get rejected(): ReadonlySet<string> {
      return rejected;
    },
  };
  setRenderContext(context);

  const rendered = $derived(renderInvalid || !hasErrors(typemark));

  /** How the document is rendered: with the components, or straight into the DOM. */
  const mode = $derived.by((): "components" | "direct" => {
    checkOverrideLevels(overrideLevels);
    if (!rendered) return "components";
    const overridden = new Set(Object.entries(context.components).flatMap(([name, component]) => (component === undefined || component === defaultComponents[name as ComponentName] ? [] : [name])));
    const depth = renderDepth(typemark.document, overridden, overrideLevels);
    if (!BROWSER) {
      if (depth > SERVER_DEPTH_LIMIT) throw new TypemarkDepthError(depth, SERVER_DEPTH_LIMIT, "Svelte server rendering");
      return "components";
    }
    if (depth > CLIENT_DEPTH_LIMIT) {
      if (overridden.size > 0) throw new TypemarkDepthError(depth, CLIENT_DEPTH_LIMIT, "Svelte client rendering with overrides");
      if (depth > DIRECT_DEPTH_LIMIT) throw new TypemarkDepthError(depth, DIRECT_DEPTH_LIMIT, "Svelte client rendering");
      return "direct";
    }
    return "components";
  });

  const DocumentComponent = $derived(pick(context, "document"));
</script>

{#if rendered}
  {#key components}
    {#if mode === "direct"}
      <article class="typemark-document" {@attach (article) => fillDocument(article, typemark.document, rejected)}></article>{NEWLINE}
    {:else}
      <DocumentComponent node={typemark.document}
        >{NEWLINE}<RenderBlocks nodes={typemark.document.children} tight={false} atLineStart end /></DocumentComponent
      >{NEWLINE}
    {/if}
  {/key}
{/if}
