<script lang="ts">
  // A test override: an {#each} block around the default component.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
  const all = $derived([props]);
</script>

{#each all as one, i (i)}<Default {...one} />{/each}
