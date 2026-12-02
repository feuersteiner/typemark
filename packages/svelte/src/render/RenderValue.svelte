<script lang="ts">
  // A value in a <dd> or <td> (spec 17.2). Structural values are never data,
  // so they render nothing here.
  import type { Property } from "typemark";
  import { getRenderContext, pick } from "../context.js";
  import RenderInlines from "./RenderInlines.svelte";

  let { node }: { node: Property["value"] } = $props();

  const context = getRenderContext();
  const TextValue = pick(context, "text-value");
  const MarkdownValue = pick(context, "markdown-value");
  const NumberValue = pick(context, "number-value");
  const BooleanValue = pick(context, "boolean-value");
  const InvalidValue = pick(context, "invalid-value");
</script>

{#if node.type === "text-value"}
  <TextValue {node} />
{:else if node.type === "markdown-value"}
  <MarkdownValue {node}><RenderInlines nodes={node.children} /></MarkdownValue>
{:else if node.type === "number-value"}
  <NumberValue {node} />
{:else if node.type === "boolean-value"}
  <BooleanValue {node} />
{:else if node.type === "invalid-value"}
  <InvalidValue {node} />
{:else if node.type === "link" || node.type === "image"}
  <RenderInlines nodes={[node]} />
{/if}
