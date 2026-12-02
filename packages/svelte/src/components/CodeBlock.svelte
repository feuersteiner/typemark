<script lang="ts">
  import type { ComponentProps } from "../types.js";
  import { language } from "../mapping.js";

  let { node }: ComponentProps["code-block"] = $props();
</script>

<pre class="typemark-code-block" data-language={language(node.info)}><code class="typemark-code-block-content"
    >{node.value}</code
  ></pre>
