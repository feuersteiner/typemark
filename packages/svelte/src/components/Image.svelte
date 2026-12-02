<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, rejected }: ComponentProps["image"] = $props();
</script>

<img
  class="typemark-image"
  src={rejected ? undefined : node.src}
  alt={node.alt ?? ""}
  width={node.width}
  height={node.height}
/>
