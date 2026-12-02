<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { tight, children }: ComponentProps["paragraph"] = $props();
</script>

{#if tight}
  {@render children()}
{:else}
  <p class="typemark-paragraph">{@render children()}</p>
{/if}
