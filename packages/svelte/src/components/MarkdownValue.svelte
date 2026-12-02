<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["markdown-value"] = $props();
</script>

{@render children()}
