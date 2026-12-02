<script lang="ts">
  // The blocks of a container, each through its component with the default
  // rendering of its content as the component's children, and the newlines
  // of spec 17.2 between them.
  //
  // The components are looked up once, when the renderer is created, and
  // called directly rather than as dynamic components: every level of
  // nesting costs stack depth when Svelte creates the DOM, and the core
  // allows 64 levels (see Typemark.svelte for how a change of overrides is
  // handled).
  import type { Block, Frontmatter, List, ListItem, Section } from "typemark";
  import { getRenderContext, pick } from "../context.js";
  import { Lines, NEWLINE, taskParagraph } from "../mapping.js";
  import RenderBlocks from "./RenderBlocks.svelte";
  import RenderInlines from "./RenderInlines.svelte";
  import RenderSection from "./RenderSection.svelte";

  interface Props {
    nodes: readonly (Section | Block | Frontmatter)[];
    /** Whether the blocks are a list item's in a tight list. */
    tight: boolean;
    /** Whether the output ends with LF where the blocks start. */
    atLineStart: boolean;
    /** Whether a closing tag follows, which the mapping precedes with a newline. */
    end: boolean;
    /** A task item, whose input goes before the content of the block at `index`. */
    task?: { item: ListItem; list: List; index: number } | null;
  }

  let { nodes, tight, atLineStart, end, task = null }: Props = $props();

  const context = getRenderContext();
  const Paragraph = pick(context, "paragraph");
  const Task = pick(context, "task");
  const Heading = pick(context, "heading");
  const ThematicBreak = pick(context, "thematic-break");
  const BlockQuote = pick(context, "block-quote");
  const ListComponent = pick(context, "list");
  const ListItemComponent = pick(context, "list-item");
  const CodeBlock = pick(context, "code-block");
  const HtmlBlock = pick(context, "html-block");
  const Definition = pick(context, "definition");
  const FrontmatterComponent = pick(context, "frontmatter");

  /** Each block with the newlines written before it, and the newlines after the last one. */
  const layout = $derived.by(() => {
    const lines = new Lines<number>(atLineStart);
    lines.blocks(nodes, tight, (_, index) => index);
    if (end) lines.end();
    const items: { node: Section | Block | Frontmatter; before: string; task: ListItem | null }[] = [];
    let pending = "";
    for (const part of lines.parts) {
      const node = part === NEWLINE ? undefined : nodes[part];
      if (node === undefined) {
        pending += NEWLINE;
        continue;
      }
      items.push({ node, before: pending, task: task !== null && task.index === part ? task.item : null });
      pending = "";
    }
    return { items, after: pending };
  });

  /** The task of a list item, whose input goes before its first paragraph, or null. */
  function itemTask(item: ListItem, list: List): { item: ListItem; list: List; index: number } | null {
    return item.checked === null ? null : { item, list, index: taskParagraph(item.children) };
  }
</script>

{#each layout.items as { node, before, task: item }, index (index)}{before}{#if node.type === "section"}
    <RenderSection {node} />
  {:else if node.type === "paragraph"}
    <Paragraph {node} {tight}
      >{#if item !== null && task !== null}<Task node={item} list={task.list} />{/if}<RenderInlines nodes={node.children} /></Paragraph
    >
  {:else if node.type === "heading"}
    <Heading {node}><RenderInlines nodes={node.children} /></Heading>
  {:else if node.type === "thematic-break"}
    <ThematicBreak {node} />
  {:else if node.type === "block-quote"}
    <BlockQuote {node}>{NEWLINE}<RenderBlocks nodes={node.children} tight={false} atLineStart end /></BlockQuote>
  {:else if node.type === "list"}
    <ListComponent {node}
      >{NEWLINE}{#each node.children as child, i (i)}<ListItemComponent node={child} list={node}
          ><RenderBlocks
            nodes={child.children}
            tight={node.tight}
            atLineStart={false}
            end={false}
            task={itemTask(child, node)}
          /></ListItemComponent
        >{NEWLINE}{/each}</ListComponent
    >
  {:else if node.type === "code-block"}
    <CodeBlock {node} />
  {:else if node.type === "html-block"}
    <HtmlBlock {node} />
  {:else if node.type === "definition"}
    <Definition {node} />
  {:else if node.type === "frontmatter"}
    <FrontmatterComponent {node} />
  {/if}{/each}{layout.after}
