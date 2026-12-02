<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["html-block"] = $props();
</script>

{node.value}
