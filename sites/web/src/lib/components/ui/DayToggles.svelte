<!--
  The weekdays as one row of equal toggle pills. A pill shows the three-letter name ("Mon") when it has room for it
  and CMU's single letter (M T W R F S U) when it hasn't; either way it is announced, and titled, by the full name.
-->
<script lang="ts">
  import { DAYS, DAY_LETTERS, DAY_LONG, DAY_SHORT } from "$lib/core/time";
  import type { Day } from "$lib/core/types";
  import { toggleShare } from "./styles";

  let {
    value = $bindable([]),
    days = DAYS,
    label,
    class: className = "",
  }: {
    /** The chosen days, kept in week order. */
    value?: Day[];
    /** The days to offer: the whole week unless given. */
    days?: readonly Day[];
    /** Accessible name for the group. */
    label: string;
    class?: string;
  } = $props();

  function toggle(day: Day): void {
    value = value.includes(day) ? value.filter((d) => d !== day) : [...value, day].toSorted((a, b) => a - b);
  }
</script>

<div role="group" aria-label={label} class="flex gap-1 {className}">
  {#each days as day (day)}
    <!-- Each pill is its own container, so the label follows the pill's width however many days share the row:
         2rem of room inside the padding is a pill 42px wide, the narrowest that holds "Wed" without crowding it.
         The focus ring sits 1px closer than usual, to stay clear of the neighbors across the 4px gap. -->
    <button
      type="button"
      class="@container {toggleShare} focus-visible:outline-offset-1"
      aria-pressed={value.includes(day)}
      aria-label={DAY_LONG[day]}
      title={DAY_LONG[day]}
      onclick={() => toggle(day)}
    >
      <span class="@max-[2rem]:hidden">{DAY_SHORT[day]}</span>
      <span class="@min-[2rem]:hidden">{DAY_LETTERS[day]}</span>
    </button>
  {/each}
</div>
