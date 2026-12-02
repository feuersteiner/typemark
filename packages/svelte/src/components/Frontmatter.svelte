<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["frontmatter"] = $props();
</script>

{node.value}
