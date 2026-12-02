<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["block-quote"] = $props();
</script>

<blockquote class="typemark-block-quote">{@render children()}</blockquote>
