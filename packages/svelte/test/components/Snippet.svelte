<script lang="ts">
  // A test override: the default component rendered through a snippet.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
</script>

{#snippet inner()}<Default {...props} />{/snippet}{@render inner()}
