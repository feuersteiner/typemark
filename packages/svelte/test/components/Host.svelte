<script lang="ts">
  // A test host whose props of Typemark change after mounting, through set().
  import type { Typemark as Tree } from "typemark";
  import { Typemark, type Overrides } from "@typemark/svelte";

  let typemark = $state.raw<Tree | null>(null);
  let components = $state.raw<Overrides>({});
  let renderInvalid = $state(false);

  export function set(next: { typemark?: Tree; components?: Overrides; renderInvalid?: boolean }): void {
    if (next.typemark !== undefined) typemark = next.typemark;
    if (next.components !== undefined) components = next.components;
    if (next.renderInvalid !== undefined) renderInvalid = next.renderInvalid;
  }
</script>

{#if typemark !== null}
  <Typemark {typemark} {components} {renderInvalid} />
{/if}
