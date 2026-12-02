<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { node, list }: ComponentProps["task"] = $props();
</script>

<input
  class="typemark-task"
  type={list.mode === "radio" ? "radio" : "checkbox"}
  defaultChecked={node.checked === true}
  disabled
/>{" "}
