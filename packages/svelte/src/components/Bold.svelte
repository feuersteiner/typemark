<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["bold"] = $props();
</script>

<strong class="typemark-bold">{@render children()}</strong>
