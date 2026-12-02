<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["field-declaration"] = $props();
</script>

<th class="typemark-table-header">{node.name}</th>
