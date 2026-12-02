<script lang="ts">
  // A test override: a <svelte:boundary> around the default component.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
</script>

<svelte:boundary><Default {...props} /></svelte:boundary>
