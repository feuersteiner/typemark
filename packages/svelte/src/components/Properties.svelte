<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["properties"] = $props();
</script>

<dl class="typemark-properties">{@render children()}</dl>
