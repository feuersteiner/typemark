<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { children }: ComponentProps["table-cell"] = $props();
</script>

<td class="typemark-table-cell">{@render children()}</td>
