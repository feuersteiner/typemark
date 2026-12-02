<script lang="ts">
  // Inline nodes, each through its component. The components are looked up
  // once and called directly, as in RenderBlocks.svelte. Where the
  // component of an inline span (italic, bold, underline, link) is the
  // default one, its element is written here instead: a component and its
  // children snippet cost more stack than the element itself, and spans
  // nest up to 64 deep (see RenderBlocks.svelte). This markup is the
  // default components' own; the override tests check that both give the
  // same output.
  import type { Inline } from "typemark";
  import { getRenderContext, pick } from "../context.js";
  import { defaultComponents } from "../defaults.js";
  import { isRejected } from "../mapping.js";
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
  const fast = {
    italic: Italic === defaultComponents.italic,
    bold: Bold === defaultComponents.bold,
    underline: Underline === defaultComponents.underline,
    link: Link === defaultComponents.link,
  };
</script>

{#each nodes as node, index (index)}
  {#if node.type === "text"}
    <Text {node} />
  {:else if node.type === "italic" && fast.italic}
    <em class="typemark-italic"><RenderInlines nodes={node.children} /></em>
  {:else if node.type === "bold" && fast.bold}
    <strong class="typemark-bold"><RenderInlines nodes={node.children} /></strong>
  {:else if node.type === "underline" && fast.underline}
    <u class="typemark-underline"><RenderInlines nodes={node.children} /></u>
  {:else if node.type === "link" && fast.link}
    {@const rejected = isRejected(context.rejected, node.destination, "link")}
    <a class="typemark-link" href={rejected ? undefined : node.destination} title={node.title}><RenderInlines nodes={node.children} /></a>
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
    <Link {node} rejected={isRejected(context.rejected, node.destination, "link")}><RenderInlines nodes={node.children} /></Link>
  {:else if node.type === "image"}
    <Image {node} rejected={isRejected(context.rejected, node.src, "image")} />
  {:else if node.type === "html-inline"}
    <HtmlInline {node} />
  {/if}
{/each}
