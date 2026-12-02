<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, children }: ComponentProps["property"] = $props();
</script>

<dt class="typemark-property-name">{node.name}</dt>{"\n"}<dd class="typemark-property-value">{@render children()}</dd>
