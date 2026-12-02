<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, children }: ComponentProps["list"] = $props();
</script>

{#if node.ordered}
  <ol class="typemark-list" start={node.start === "1" ? undefined : Number(node.start)}>{@render children()}</ol>
{:else}
  <ul class="typemark-list">{@render children()}</ul>
{/if}
