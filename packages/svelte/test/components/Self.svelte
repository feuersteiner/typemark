<script lang="ts">
  // A test override that renders its element itself, with the children it is
  // given, as an override that replaces the default does: the same markup as
  // the default component of `name`, for the components through which deep
  // documents nest. Any other name renders the default component.
  import type { Component, Snippet } from "svelte";

  interface Props {
    name: string;
    component: Component<Record<string, unknown>>;
    props: Record<string, unknown> & { children?: Snippet; header?: Snippet };
  }

  let { name, component, props }: Props = $props();
  const Default = $derived(component);
  const node = $derived(props["node"] as Record<string, unknown> | undefined);
  const tags: Record<string, [string, string]> = {
    document: ["article", "typemark-document"],
    section: ["section", "typemark-section"],
    properties: ["dl", "typemark-properties"],
    "table-row": ["tr", "typemark-table-row"],
    "table-cell": ["td", "typemark-table-cell"],
    "block-quote": ["blockquote", "typemark-block-quote"],
    "list-item": ["li", "typemark-list-item"],
    italic: ["em", "typemark-italic"],
    bold: ["strong", "typemark-bold"],
    underline: ["u", "typemark-underline"],
  };
  const tag = $derived(tags[name]);
  const table = "table";
  const thead = "thead";
  const tbody = "tbody";
  const tr = "tr";
</script>

{#if tag !== undefined}
  <svelte:element this={tag[0]} class={tag[1]}>{@render props.children?.()}</svelte:element>
{:else if name === "heading"}
  <svelte:element this={`h${node?.["depth"]}`} class="typemark-heading">{@render props.children?.()}</svelte:element>
{:else if name === "paragraph" && props["tight"] === true}
  {@render props.children?.()}
{:else if name === "paragraph"}
  <p class="typemark-paragraph">{@render props.children?.()}</p>
{:else if name === "field" || name === "markdown-value"}
  {@render props.children?.()}
{:else if name === "property"}
  <dt class="typemark-property-name">{node?.["name"]}</dt>{"\n"}<dd class="typemark-property-value">{@render props.children?.()}</dd>
{:else if name === "layout" && node?.["mode"] === "grid"}
  <div class="typemark-grid" data-columns={node["columns"]} data-rows={node["rows"]}>{@render props.children?.()}</div>
{:else if name === "layout"}
  <div class="typemark-{node?.['mode']}">{@render props.children?.()}</div>
{:else if name === "list" && node?.["ordered"] === true}
  <ol class="typemark-list" start={node["start"] === "1" ? undefined : Number(node["start"])}>{@render props.children?.()}</ol>
{:else if name === "list"}
  <ul class="typemark-list">{@render props.children?.()}</ul>
{:else if name === "link"}
  <a class="typemark-link" href={props["rejected"] === true ? undefined : (node?.["destination"] as string)} title={node?.["title"] as string | null}
    >{@render props.children?.()}</a
  >
{:else if name === "table"}
  <svelte:element this={table} class="typemark-table"
    >{"\n"}<svelte:element this={thead} class="typemark-table-head"
      >{"\n"}<svelte:element this={tr} class="typemark-table-row">{"\n"}{@render props.header?.()}</svelte:element
      >{"\n"}</svelte:element
    >{"\n"}<svelte:element this={tbody} class="typemark-table-body">{"\n"}{@render props.children?.()}</svelte:element
    >{"\n"}</svelte:element
  >
{:else}
  <Default {...props} />
{/if}
