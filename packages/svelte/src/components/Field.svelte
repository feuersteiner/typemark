<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["field"] = $props();
</script>

{@render children()}
