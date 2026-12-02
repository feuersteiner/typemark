<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["section"] = $props();
</script>

<section class="typemark-section">{@render children()}</section>
