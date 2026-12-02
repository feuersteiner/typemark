<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["number-value"] = $props();
</script>

{node.value}
