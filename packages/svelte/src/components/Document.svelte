<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["document"] = $props();
</script>

<article class="typemark-document">{@render children()}</article>
