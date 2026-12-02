<script lang="ts">
  // A test override: renders only an empty marker element, in place of the
  // default component.
  let { name }: { name: string } = $props();
</script>

<typemark-override data-component={name}></typemark-override>
