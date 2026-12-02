<script lang="ts">
  // A test override: renders the default component with the props it was
  // given, as an override that wraps the default does.
  import type { Component } from "svelte";

  let { component, props }: { component: Component<Record<string, unknown>>; props: Record<string, unknown> } = $props();
  const Default = $derived(component);
</script>

<Default {...props} />
