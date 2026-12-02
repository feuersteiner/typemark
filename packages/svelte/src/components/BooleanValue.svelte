<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["boolean-value"] = $props();
</script>

{node.value ? "true" : "false"}
