<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["list-item"] = $props();
</script>

<li class="typemark-list-item">{@render children()}</li>
