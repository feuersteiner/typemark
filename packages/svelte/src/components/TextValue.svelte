<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["text-value"] = $props();
</script>

{node.value}
