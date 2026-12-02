<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["table-row"] = $props();
</script>

<tr class="typemark-table-row">{@render children()}</tr>
