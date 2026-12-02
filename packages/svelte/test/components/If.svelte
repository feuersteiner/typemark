<script lang="ts">
  // A test override: an {#if} block around the default component.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
  const shown = $derived(props !== null);
</script>

{#if shown}<Default {...props} />{/if}
