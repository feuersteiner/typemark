<script lang="ts">
  // A section (spec 17.2): its heading, its structural declarations (which
  // render nothing by default), its data properties, its body blocks, and
  // its child sections, arranged as a table, in a layout, or in order. Every
  // part is a block element, so each is followed by a newline. The
  // components are looked up once and called directly, as in
  // RenderBlocks.svelte.
  import type { Block, Property, Section } from "typemark";
  import { getRenderContext, pick } from "../context.js";
  import { isStructural, NEWLINE } from "../mapping.js";
  import RenderBlocks from "./RenderBlocks.svelte";
  import RenderInlines from "./RenderInlines.svelte";
  import RenderSection from "./RenderSection.svelte";
  import RenderValue from "./RenderValue.svelte";

  let { node }: { node: Section } = $props();

  const context = getRenderContext();
  const SectionComponent = pick(context, "section");
  const Heading = pick(context, "heading");
  const TypeName = pick(context, "type-name");
  const SchemaComponent = pick(context, "schema");
  const ListMode = pick(context, "list-mode");
  const Properties = pick(context, "properties");
  const PropertyComponent = pick(context, "property");
  const Table = pick(context, "table");
  const FieldDeclaration = pick(context, "field-declaration");
  const TableRow = pick(context, "table-row");
  const TableCell = pick(context, "table-cell");
  const Field = pick(context, "field");
  const LayoutComponent = pick(context, "layout");

  const declarations = $derived(node.properties.filter((property) => isStructural(node, property)));
  const data = $derived(node.properties.filter((property) => !isStructural(node, property)));
  const body = $derived(node.children.filter((child): child is Block => child.type !== "section"));
  const sections = $derived(node.children.filter((child): child is Section => child.type === "section"));
  const table = $derived(node.properties.find((property) => property.name === "table")?.value);
  const layout = $derived(node.properties.find((property) => property.name === "layout")?.value);

  function field(row: Section, name: string) {
    return row.fields?.find((candidate) => candidate.name === name) ?? null;
  }

  function declared(property: Property) {
    return property.value;
  }
</script>

<SectionComponent {node}
  >{NEWLINE}<Heading node={node.heading}><RenderInlines nodes={node.heading.children} /></Heading
  >{NEWLINE}{#each declarations as property, i (i)}
    {@const value = declared(property)}
    {#if value.type === "type-name"}
      <TypeName node={value} {property} />
    {:else if value.type === "schema"}
      <SchemaComponent node={value} {property} />
    {:else if value.type === "list-mode"}
      <ListMode node={value} {property} />
    {/if}
  {/each}{#if data.length > 0}<Properties section={node} properties={data}
      >{NEWLINE}{#each data as property, i (i)}<PropertyComponent node={property}><RenderValue node={property.value} /></PropertyComponent
        >{NEWLINE}{/each}</Properties
    >{NEWLINE}{/if}{#if table?.type === "schema"}
    {@const schema = table}
    <RenderBlocks nodes={body} tight={false} atLineStart end={false} /><Table section={node} {schema}
      >{#snippet header()}
        {#each schema.fields as declaration, i (i)}<FieldDeclaration node={declaration} />{NEWLINE}{/each}
      {/snippet}{#each sections as row, i (i)}<TableRow node={row} {schema}
          >{NEWLINE}{#each schema.fields as declaration, j (j)}
            {@const supplied = field(row, declaration.name)}
            <TableCell {declaration} field={supplied}
              >{#if supplied !== null}<Field node={supplied}><RenderValue node={supplied.value} /></Field>{/if}</TableCell
            >{NEWLINE}{/each}</TableRow
        >{NEWLINE}{/each}</Table
    >{NEWLINE}
  {:else if layout?.type === "layout"}
    <RenderBlocks nodes={body} tight={false} atLineStart end={false} /><LayoutComponent node={layout} section={node}
      >{NEWLINE}{#each sections as section, i (i)}<RenderSection node={section} />{NEWLINE}{/each}</LayoutComponent
    >{NEWLINE}
  {:else}
    <RenderBlocks nodes={[...body, ...sections]} tight={false} atLineStart end={false} />
  {/if}</SectionComponent
>
