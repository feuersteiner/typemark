<script lang="ts">
  import type { ComponentProps } from "../types.js";

  let { header, children }: ComponentProps["table"] = $props();

  // The HTML mapping writes a line feed inside <table>, <thead>, <tbody> and
  // <tr>, which the HTML parser keeps as text nodes. Svelte's compiler
  // rejects text written directly inside these elements, so they are
  // written with <svelte:element>, which renders the same elements.
  const table = "table";
  const thead = "thead";
  const tbody = "tbody";
  const tr = "tr";
</script>

<svelte:element this={table} class="typemark-table"
  >{"\n"}<svelte:element this={thead} class="typemark-table-head"
    >{"\n"}<svelte:element this={tr} class="typemark-table-row">{"\n"}{@render header()}</svelte:element
    >{"\n"}</svelte:element
  >{"\n"}<svelte:element this={tbody} class="typemark-table-body">{"\n"}{@render children()}</svelte:element
  >{"\n"}</svelte:element
>
