<script lang="ts">
  // A test override that adds five levels: {#if}, {#each} and
  // <svelte:boundary> around the default component.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
  const shown = $derived(props !== null);
  const all = $derived([props]);
</script>

{#if shown}{#each all as one, i (i)}<svelte:boundary><Default {...one} /></svelte:boundary>{/each}{/if}
