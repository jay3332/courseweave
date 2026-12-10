<script lang="ts">
  import { UsersRound } from "@lucide/svelte";
  import Popover from "$lib/components/ui/Popover.svelte";
  import { reservationCodeNames, reservationParts } from "$lib/core/reservations";
  import type { Section } from "$lib/core/types";

  let { section, suffix = "" }: { section: Section; suffix?: string } = $props();

  const reservations = $derived(section.reservations ?? []);
  const count = $derived(
    section.capacity === undefined ? (reservations.length > 0 ? "Seats" : "") : `${section.capacity}${suffix}`,
  );
  const parts = $derived(reservationParts(reservations));
  const codes = $derived(reservationCodeNames(reservations));
</script>

{#if reservations.length === 0}
  <span class="tabular">{count}</span>
{:else}
  <Popover label="Seat reservations" placement="bottom-end" class="w-[min(90vw,20rem)] p-3">
    {#snippet trigger(props)}
      <button
        type="button"
        {...props}
        class="tabular inline-flex min-h-8 items-center gap-1 rounded-tag underline decoration-line-strong decoration-dotted underline-offset-2 hover:text-strong"
      >
        <UsersRound aria-hidden="true" class="size-3.5 text-muted" />
        {count}<span class="sr-only">, with reserved seats</span>
      </button>
    {/snippet}
    <p class="text-label-lg text-strong">Seat reservations</p>
    <!-- The weight is set here because the trigger's row is medium in the narrow layout and regular in the wide one,
         and the panel would follow it. -->
    <div class="mt-1 text-body-2 font-normal text-ink">
      {#if parts.length > 1}
        <p>Reserved seats for:</p>
        <ul class="mt-0.5 flex list-disc flex-col gap-0.5 pl-5">
          {#each parts as part, index (index)}
            <li>{part}</li>
          {/each}
        </ul>
      {:else}
        <p>Reserved seats for {parts[0]}</p>
      {/if}
    </div>
    {#if codes.length > 0}
      <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-label-md">
        {#each codes as [code, name] (code)}
          <dt class="text-ink">{code}</dt>
          <dd class="font-normal text-muted">{name}</dd>
        {/each}
      </dl>
    {/if}
    <p class="mt-2 border-t border-line pt-2 text-label-md text-muted">From the Schedule of Classes.</p>
  </Popover>
{/if}
