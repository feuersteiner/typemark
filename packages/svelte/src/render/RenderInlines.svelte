<script lang="ts">
  // Inline nodes, each through its component. The components are looked up
  // once and called directly, as in RenderBlocks.svelte.
  import type { Inline } from "typemark";
  import { getRenderContext, pick } from "../context.js";
  import RenderInlines from "./RenderInlines.svelte";

  let { nodes }: { nodes: readonly Inline[] } = $props();

  const context = getRenderContext();
  const Text = pick(context, "text");
  const SoftBreak = pick(context, "soft-break");
  const HardBreak = pick(context, "hard-break");
  const Code = pick(context, "code");
  const Italic = pick(context, "italic");
  const Bold = pick(context, "bold");
  const Underline = pick(context, "underline");
  const Link = pick(context, "link");
  const Image = pick(context, "image");
  const HtmlInline = pick(context, "html-inline");
</script>

{#each nodes as node, index (index)}
  {#if node.type === "text"}
    <Text {node} />
  {:else if node.type === "soft-break"}
    <SoftBreak {node} />
  {:else if node.type === "hard-break"}
    <HardBreak {node} />
  {:else if node.type === "code"}
    <Code {node} />
  {:else if node.type === "italic"}
    <Italic {node}><RenderInlines nodes={node.children} /></Italic>
  {:else if node.type === "bold"}
    <Bold {node}><RenderInlines nodes={node.children} /></Bold>
  {:else if node.type === "underline"}
    <Underline {node}><RenderInlines nodes={node.children} /></Underline>
  {:else if node.type === "link"}
    <Link {node} rejected={context.rejected.has(node.destination)}><RenderInlines nodes={node.children} /></Link>
  {:else if node.type === "image"}
    <Image {node} rejected={context.rejected.has(node.src)} />
  {:else if node.type === "html-inline"}
    <HtmlInline {node} />
  {/if}
{/each}
