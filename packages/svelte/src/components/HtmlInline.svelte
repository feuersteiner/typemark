<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["html-inline"] = $props();
</script>

{node.value}
