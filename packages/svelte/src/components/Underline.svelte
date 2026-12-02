<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["underline"] = $props();
</script>

<u class="typemark-underline">{@render children()}</u>
