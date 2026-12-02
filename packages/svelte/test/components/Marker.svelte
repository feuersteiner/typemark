<script lang="ts">
  // A test override: renders the default component with the props it was
  // given, inside a marker element.
  import type { Component } from "svelte";

  interface Props {
    name: string;
    component: Component<Record<string, unknown>>;
    props: Record<string, unknown>;
  }

  let { name, component, props }: Props = $props();
  const Default = $derived(component);
</script>

<typemark-override data-component={name}><Default {...props} /></typemark-override>
