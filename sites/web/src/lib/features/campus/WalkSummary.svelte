<!--
  The schedule page's "Walks" group: the back-to-back classes that are a rush to get between (or can't be made in
  time), or a line saying there are none, and a way into the campus map. Rooms are for signed-in students
  (decision 20), so the page shows this only then.
-->
<script lang="ts">
  import { Check, Map as MapIcon, TriangleAlert } from "@lucide/svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import { commuteSessions, formatMinutes, planWeek, walkIssues, type WalkIssue } from "$lib/core/campus/commute";
  import type { Term } from "$lib/core/data";
  import type { ScheduleView } from "$lib/core/state/schedule-view";
  import { isScheduled } from "$lib/core/time";
  import type { Day } from "$lib/core/types";
  import { resource } from "$lib/data";
  import { loadWalkingCampus } from "./campus-data";
  import { dayList, issueText, longestDirect } from "./commute-view";

  let {
    view,
    term,
    onopen,
  }: {
    view: ScheduleView;
    term: Term;
    /** Open the campus map, on a rush's day and mini when one was picked. */
    onopen: (day?: Day, mini?: number) => void;
  } = $props();

  const hasRooms = $derived(
    view.placed.some((e) => e.parts.some((p) => p.meetings.some((m) => isScheduled(m) && m.building !== null))),
  );
  // The campus data is its own download (and, signed in, the inside of the buildings another): fetched only for a
  // schedule that has a room to place.
  const campus = resource(() => (hasRooms ? loadWalkingCampus() : null));
  const issues = $derived(campus.value === undefined ? [] : walkIssues(campus.value, view.placed, term.meta.minis));
  const longest = $derived.by(() => {
    const map = campus.value;
    if (map === undefined) return null;
    const each = commuteSessions(view.placed, term.meta.minis).map((mini) =>
      longestDirect(planWeek(map, view.placed, mini)),
    );
    return each.reduce((best, next) => (next !== null && (best === null || next.leg.seconds > best.leg.seconds) ? next : best), null);
  });
  const miniName = (mini: number): string => term.meta.minis.find((m) => m.number === mini)?.name ?? `Mini ${mini}`;

  function show(issue: WalkIssue): void {
    onopen(issue.days[0], issue.minis?.[0]);
  }
</script>

<div class="flex flex-col gap-3">
  {#if !hasRooms}
    <p class="text-body-2 text-muted">Rooms aren't announced for these sections yet, so there are no walks to check.</p>
  {:else if campus.status === "error"}
    <p class="text-body-2 text-muted">Couldn't check the walks. {campus.error}</p>
  {:else if campus.value === undefined}
    <p class="text-body-2 text-muted" aria-live="polite">Checking the walks&hellip;</p>
  {:else if issues.length > 0}
    <ul class="-mx-2 flex flex-col gap-1" aria-label="Rushed walks">
      {#each issues as issue (`${issue.leg.from.key}>${issue.leg.to.key}`)}
        {@const text = issueText(issue, miniName)}
        <li>
          <button
            type="button"
            class="flex w-full items-start gap-2 rounded-field px-2 py-1.5 text-left hover:bg-hover"
            onclick={() => show(issue)}
          >
            <TriangleAlert
              aria-hidden="true"
              class="mt-0.5 size-4 shrink-0 {issue.level === 'late' ? 'text-danger' : 'text-warn'}"
            />
            <span class="min-w-0 flex-1">
              <span class="block text-body-2 text-strong"
                >{text.main}<span class="sr-only">: {issue.level === "late" ? "can't be made in time" : "a rush"}</span
                ></span
              >
              <span class="block text-label-md font-normal text-muted">{text.note}</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="flex items-start gap-2 text-body-2 text-ink" aria-live="polite">
      <Check aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-ok" />
      <span>
        No rushed walks.
        {#if longest}
          The longest between back-to-back classes is about {formatMinutes(longest.leg.minutes)}, {longest.leg.from
            .place.label} to {longest.leg.to.place.label} ({dayList(longest.days)}).
        {/if}
      </span>
    </p>
  {/if}
  <Button size="sm" icon={MapIcon} class="self-start" onclick={() => onopen()}>Open campus map</Button>
</div>
