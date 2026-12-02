<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node }: ComponentProps["code"] = $props();
</script>

<code class="typemark-code">{node.value}</code>
