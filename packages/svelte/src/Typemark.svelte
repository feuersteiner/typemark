<script lang="ts" generics="C extends Overrides = Overrides">
  // Renders a `Typemark` object: the HTML of spec section 17, with any
  // component replaced by `components`. A document with errors renders
  // nothing unless `renderInvalid` is set.
  //
  // The renderer looks the components up once (see RenderBlocks.svelte), so
  // it is created again, inside {#key}, when `components` changes. A new
  // `typemark` updates the rendering in place.
  import { pick, setRenderContext } from "./context.js";
  import { hasErrors, NEWLINE, rejectedDestinations } from "./mapping.js";
  import RenderBlocks from "./render/RenderBlocks.svelte";
  import type { Overrides, TypemarkProps } from "./types.js";

  let { typemark, components, renderInvalid = false }: TypemarkProps<C> = $props();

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

  const DocumentComponent = $derived(pick(context, "document"));
</script>

{#if renderInvalid || !hasErrors(typemark)}
  {#key components}
    <DocumentComponent node={typemark.document}
      >{NEWLINE}<RenderBlocks nodes={typemark.document.children} tight={false} atLineStart end /></DocumentComponent
    >{NEWLINE}
  {/key}
{/if}
