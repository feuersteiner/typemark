<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["italic"] = $props();
</script>

<em class="typemark-italic">{@render children()}</em>
