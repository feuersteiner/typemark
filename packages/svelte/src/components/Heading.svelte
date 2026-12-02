<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, children }: ComponentProps["heading"] = $props();
</script>

<svelte:element this={`h${node.depth}`} class="typemark-heading">{@render children()}</svelte:element>
