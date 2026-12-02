<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["text"] = $props();
</script>

{node.value}
