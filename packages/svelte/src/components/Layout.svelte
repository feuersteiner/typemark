<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, children }: ComponentProps["layout"] = $props();
</script>

{#if node.mode === "grid"}
  <div class="typemark-grid" data-columns={node.columns} data-rows={node.rows}>{@render children()}</div>
{:else}
  <div class="typemark-{node.mode}">{@render children()}</div>
{/if}
