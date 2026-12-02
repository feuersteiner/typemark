<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, rejected, children }: ComponentProps["link"] = $props();
</script>

<a class="typemark-link" href={rejected ? undefined : node.destination} title={node.title}>{@render children()}</a>
