<!--
  Where a schedule's classes and final exams are on campus, and the walks between them, opened from the schedules
  page (`/schedules?term=F26&map=1`). One day at a time: the day's stops in order, how long each move between them
  takes and whether it is a rush, and the same on a map. Buildings and paths come from core/campus (CMU Maps and
  OpenStreetMap). A signed-in student's campus also has the inside of the buildings (CMU Maps' rooms, graph and
  floor plans): walks then run from room to room through the buildings, and the map draws the floors they cross.
  Rooms link to CMU Maps.
-->
<script lang="ts">
  import { ExternalLink, Footprints, LogIn, TriangleAlert } from "@lucide/svelte";
  import { api } from "$lib/api";
  import type { FinalExam } from "$lib/api/types";
  import Button from "$lib/components/ui/Button.svelte";
  import Dialog from "$lib/components/ui/Dialog.svelte";
  import SegmentedControl from "$lib/components/ui/SegmentedControl.svelte";
  import Skeleton from "$lib/components/ui/Skeleton.svelte";
  import { codeLink, toggleShare } from "$lib/components/ui/styles";
  import {
    allClassStops,
    commuteSessions,
    examStop,
    planDay,
    planWeek,
    type DayPlan,
    type Leg,
    type Stop,
  } from "$lib/core/campus/commute";
  import { directionsUrl, mapsUrl } from "$lib/core/campus/places";
  import { courseColorStyle } from "$lib/core/colors";
  import type { Term } from "$lib/core/data";
  import { coursePath } from "$lib/core/routes";
  import type { ScheduleView } from "$lib/core/state/schedule-view";
  import { DAY_LONG, DAY_SHORT, formatTimeRange } from "$lib/core/time";
  import type { Day } from "$lib/core/types";
  import { catalog, resource, session } from "$lib/data";
  import { examDay, matchFinals } from "$lib/features/finals/finals";
  import { loadFloorPlans, loadWalkingCampus } from "./campus-data";
  import CampusMap from "./CampusMap.svelte";
  import {
    daySummary,
    legId,
    legText,
    mapPins,
    mapRoutes,
    placeNote,
    placesSummary,
    shownFloors,
  } from "./commute-view";

  let {
    open = $bindable(false),
    term,
    view,
    scheduleName,
    startDay,
    startMini,
    onclose,
  }: {
    open?: boolean;
    term: Term;
    view: ScheduleView;
    scheduleName: string;
    /** The day to open on, such as the day of a rush picked on the schedule page; else every place at once. */
    startDay?: Day | null;
    /** The mini to open on, when the schedule has mini courses; else the one under way. */
    startMini?: number | null;
    onclose?: () => void;
  } = $props();

  const termId = $derived(term.meta.id);
  const campus = resource(() => (open ? loadWalkingCampus() : null));
  /** The campus has the inside of the buildings: this student is signed in and the catalog carries it. */
  const indoors = $derived(campus.value?.indoor !== undefined);
  let mode = $state<"classes" | "finals">("classes");
  let pickedDay = $state<Day | null>(null);
  /** "All" is picked, as it is to begin with: every place the classes meet at once, with no walks. */
  let pickedAll = $state(true);
  let pickedMini = $state<number | null>(null);
  let selected = $state<string | null>(null);
  /** The building whose floors the student is choosing among, and the floors picked so far by building. */
  let focused = $state<string | null>(null);
  let picked = $state<Record<string, string>>({});

  // Each opening starts from what the schedule page asked for: a day, or else the whole schedule's places.
  $effect(() => {
    if (!open) return;
    pickedDay = startDay ?? null;
    pickedAll = (startDay ?? null) === null;
    pickedMini = startMini ?? null;
    mode = "classes";
    selected = null;
  });

  // Classes: one session (a mini, or the whole semester) and one day of it.
  const sessions = $derived(commuteSessions(view.placed, term.meta.minis));
  const mini = $derived.by(() => {
    if (pickedMini !== null && sessions.includes(pickedMini)) return pickedMini;
    const today = new Date().toISOString().slice(0, 10);
    const minis = term.meta.minis.filter((m) => sessions.includes(m.number));
    return (minis.find((m) => today <= m.end) ?? minis.at(-1))?.number ?? null;
  });
  const week = $derived(campus.value === undefined ? [] : planWeek(campus.value, view.placed, mini));
  const day = $derived.by(() => {
    if (pickedDay !== null && week.some((p) => p.day === pickedDay)) return pickedDay;
    const today = ((new Date().getDay() + 6) % 7) as Day;
    return (week.find((p) => p.day === today) ?? week.at(0))?.day ?? null;
  });
  const plan = $derived(week.find((p) => p.day === day) ?? null);
  // Every place at once: when "All" is picked, and when no class has a set time, so there are no days to show.
  const everywhere = $derived(
    campus.value === undefined ? [] : allClassStops(campus.value, view.placed, term.meta.minis),
  );
  const all = $derived(pickedAll || (week.length === 0 && everywhere.length > 0));
  const located = $derived(week.some((p) => p.stops.some((s) => s.place.kind === "building")));

  // Final exams: the registrar's schedule and the student's SIO import, matched as the final exams dialog does.
  const registrar = resource(() => (open && mode === "finals" ? catalog.finals(termId) : null));
  let imported = $state<FinalExam[]>([]);
  $effect(() => {
    const id = termId;
    imported = [];
    if (!open || mode !== "finals" || session.status !== "signed-in") return;
    let live = true;
    api.finals.list(id).then(
      (list) => {
        if (live) imported = list;
      },
      () => {},
    );
    return () => {
      live = false;
    };
  });
  const examDays = $derived.by((): { date: string; plan: DayPlan }[] => {
    const map = campus.value;
    if (map === undefined || mode !== "finals") return [];
    const byDate = new Map<string, Stop[]>();
    for (const final of matchFinals(view.entries, registrar.value ?? null, imported)) {
      const stop = final.exam === null ? null : examStop(map, final, final.exam);
      if (stop === null || final.exam === null) continue;
      byDate.set(final.exam.date, [...(byDate.get(final.exam.date) ?? []), stop]);
    }
    return [...byDate.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([date, stops]) => ({ date, plan: planDay(map, 0, stops) }));
  });

  // What the list and the map show: one day of classes, every place they meet, or every exam day.
  const groups = $derived.by((): { key: string; title: string; summary: string; plan: DayPlan }[] => {
    if (mode === "finals") {
      return examDays.map(({ date, plan: p }) => ({ key: date, title: examDay(date), summary: daySummary(p, "exam"), plan: p }));
    }
    if (all) {
      const everything: DayPlan = { day: 0, stops: everywhere, legs: [], walking: 0 };
      return [{ key: "all", title: "All classes", summary: placesSummary(everywhere), plan: everything }];
    }
    return plan === null ? [] : [{ key: `day-${plan.day}`, title: DAY_LONG[plan.day], summary: daySummary(plan), plan }];
  });
  const stops = $derived(groups.flatMap((g) => g.plan.stops));
  const legs = $derived(groups.flatMap((g) => g.plan.legs));
  const numbers = $derived(new Map(stops.map((s, i) => [s.key, i + 1])));
  const legInto = $derived(new Map(legs.map((leg) => [leg.to.key, leg])));
  /** The day each exam is on, for its marker: exam days are all on the map at once. */
  const examDates = $derived(
    new Map(examDays.flatMap(({ date, plan: p }) => p.stops.map((s) => [s.key, examDay(date)] as const))),
  );
  const pins = $derived(mapPins(stops, mode === "finals" ? examDates : undefined));
  const routes = $derived(mapRoutes(legs));
  const fitKey = $derived(
    `${mode}|${all ? "all" : `${mini}|${day}`}|${view.schedule?.id ?? ""}|${stops.map((s) => s.key).join()}`,
  );

  // A selection, and the floors picked, belong to the day they were made on.
  $effect(() => {
    void fitKey;
    selected = null;
    focused = null;
    picked = {};
  });

  // Floor plans: one floor a building, for the buildings with something on them (commute-view's shownFloors) and
  // the one whose floors are being looked through, which starts on its entrance level.
  const floors = $derived.by(() => {
    const map = campus.value;
    if (map?.indoor === undefined) return [];
    const shown = shownFloors(stops, legs, selected, picked);
    const building = focused === null ? undefined : map.byCode.get(focused);
    if (building !== undefined && !shown.has(building.code)) {
      const level = building.entry ?? building.floors.at(0);
      if (level !== undefined) shown.set(building.code, level);
    }
    return [...shown].map(([code, level]) => `${code}-${level}`).toSorted();
  });
  const floorKey = $derived(floors.join());
  const plans = resource(() => {
    const map = campus.value;
    return map === undefined || floorKey === "" ? null : loadFloorPlans(map, floorKey.split(","));
  });

  function select(id: string | null): void {
    selected = id;
    // Picking a class shows its building's floors to switch between; a walk has several buildings, so none.
    const stop = stops.find((s) => s.key === id);
    const building = stop?.place.kind === "building" ? stop.place.building : null;
    focused = indoors && building !== null && building.floors.length > 0 ? building.code : null;
  }

  function issues(p: DayPlan): Leg["level"] {
    if (p.legs.some((leg) => leg.level === "late")) return "late";
    return p.legs.some((leg) => leg.level === "tight") ? "tight" : "ok";
  }

  const toneText = { ok: "text-ink", quiet: "text-muted", tight: "text-warn", late: "text-danger" } as const;
</script>

{#snippet stopRow(stop: Stop)}
  {@const url = mapsUrl(stop.place)}
  <li>
    <div
      class="flex items-start gap-3 rounded-field px-2 py-2 {selected === stop.key ? 'bg-selected' : ''}"
      style={courseColorStyle(stop.color)}
    >
      <button
        type="button"
        class="course-block tabular mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-label-md font-semibold"
        aria-pressed={selected === stop.key}
        aria-label="Show stop {numbers.get(stop.key)} on the map"
        disabled={stop.place.kind !== "building"}
        onclick={() => select(selected === stop.key ? null : stop.key)}>{numbers.get(stop.key)}</button
      >
      <div class="min-w-0 flex-1">
        <p class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span class="flex items-baseline gap-1.5 whitespace-nowrap">
            <a href={coursePath(stop.code, termId)} class="{codeLink} text-label-lg">{stop.code}</a>
            <span class="text-body-2 text-ink">{stop.part}</span>
          </span>
          <span class="tabular text-body-2 whitespace-nowrap text-ink"
            >{stop.when ?? formatTimeRange(stop.start, stop.end)}</span
          >
        </p>
        <p class="text-body-2 {stop.place.kind === 'building' ? 'text-ink' : 'text-muted'}">
          {#if url}
            <a
              href={url}
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-1 text-accent-ink underline underline-offset-2"
              title="Open {stop.place.label} in CMU Maps"
              >{stop.place.label}<ExternalLink aria-hidden="true" class="size-3.5" /><span class="sr-only">
                (opens CMU Maps)</span
              ></a
            >
          {:else if stop.place.kind === "tba" && mode === "classes" && !session.signedIn}
            Room shown when you sign in
          {:else}
            {stop.place.label}
          {/if}
          {#if stop.place.kind === "building"}
            <span class="text-muted">&middot; {placeNote(stop)}</span>
          {:else if stop.place.kind === "unknown"}
            <span class="text-muted">&middot; not on the map</span>
          {/if}
        </p>
      </div>
    </div>
  </li>
{/snippet}

{#snippet legRow(leg: Leg)}
  {@const text = legText(leg, mode === "finals" ? "exams" : "classes")}
  {@const id = legId(leg)}
  {@const directions = directionsUrl(leg.from.place, leg.to.place)}
  {@const warned = leg.level !== "ok"}
  <li class="my-0.5 ml-[22px] border-l-2 border-dotted border-line-strong pl-5">
    <div
      class="rounded-field {selected === id ? 'bg-selected' : warned ? (leg.level === 'late' ? 'bg-danger-bg' : 'bg-warn-bg') : ''}"
    >
      <button
        type="button"
        class="flex w-full items-start gap-2 rounded-field px-2.5 py-1.5 text-left hover:bg-hover"
        aria-pressed={selected === id}
        onclick={() => select(selected === id ? null : id)}
      >
        {#if warned}
          <TriangleAlert aria-hidden="true" class="mt-0.5 size-4 shrink-0 {toneText[text.tone]}" />
        {:else}
          <Footprints aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-muted" />
        {/if}
        <span class="min-w-0 flex-1">
          <span class="block text-body-2 {text.tone === 'quiet' ? 'text-muted' : 'text-strong'}">{text.main}</span>
          <span class="block text-label-md font-normal {warned ? toneText[text.tone] : 'text-muted'}">{text.note}</span>
          {#if text.route}
            <span class="block text-label-md font-normal text-muted">{text.route}</span>
          {/if}
        </span>
      </button>
      {#if selected === id && directions}
        <p class="px-2.5 pb-2 pl-[34px] text-label-md font-normal">
          <a
            href={directions}
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-accent-ink underline underline-offset-2"
            >Directions in CMU Maps<ExternalLink aria-hidden="true" class="size-3.5" /></a
          >
          {#if !indoors}<span class="text-muted">with the way through the buildings</span>{/if}
        </p>
      {/if}
    </div>
  </li>
{/snippet}

<Dialog
  bind:open
  title="Campus map"
  description="{scheduleName}, {term.meta.name}"
  size="lg"
  bodyClass=""
  class="sm:max-w-[min(1180px,calc(100vw-2rem))]"
  {onclose}
>
  <div
    class="grid lg:h-[min(72dvh,720px)] lg:grid-cols-[420px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)]"
  >
    <div class="flex flex-col gap-3 px-5 pt-4 pb-3 sm:px-6">
      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl
          label="Show"
          size="sm"
          bind:value={mode}
          options={[
            { value: "classes", label: "Classes" },
            { value: "finals", label: "Final exams" },
          ]}
        />
        {#if mode === "classes" && sessions.length > 1 && !all}
          <SegmentedControl
            label="Session"
            size="sm"
            value={String(mini)}
            onchange={(value) => (pickedMini = Number(value))}
            options={term.meta.minis
              .filter((m) => sessions.includes(m.number))
              .map((m) => ({ value: String(m.number), label: m.name }))}
          />
        {/if}
      </div>
      {#if mode === "classes" && week.length > 0}
        <div class="flex gap-1.5" role="group" aria-label="Day">
          <button
            type="button"
            class={toggleShare}
            aria-pressed={all}
            title="Every place your classes meet"
            onclick={() => (pickedAll = true)}>All</button
          >
          {#each week as p (p.day)}
            {@const level = issues(p)}
            <button
              type="button"
              class="{toggleShare} gap-1.5"
              aria-pressed={!all && p.day === day}
              onclick={() => {
                pickedAll = false;
                pickedDay = p.day;
              }}
            >
              <span class="sm:hidden">{DAY_SHORT[p.day]}</span>
              <span class="max-sm:hidden lg:hidden">{DAY_LONG[p.day]}</span>
              <span class="max-lg:hidden">{DAY_SHORT[p.day]}</span>
              {#if level !== "ok"}
                <span
                  class="size-1.5 shrink-0 rounded-full {level === 'late' ? 'bg-danger' : 'bg-warn'}"
                  title={level === "late" ? "A walk that can't be made in time" : "A rushed walk"}
                ></span>
                <span class="sr-only">{level === "late" ? "has a walk that can't be made in time" : "has a rushed walk"}</span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <div
      class="h-[44dvh] min-h-64 border-y border-line lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-auto lg:border-y-0 lg:border-l"
    >
      {#if campus.value}
        <CampusMap
          campus={campus.value}
          {pins}
          {routes}
          {selected}
          onselect={select}
          {fitKey}
          plans={plans.value ?? []}
          building={focused}
          onbuilding={(code) => (focused = code)}
          onfloor={(code, level) => (picked = { ...picked, [code]: level })}
          follow
          label={mode === "finals"
            ? "Campus map with your final exams"
            : `Campus map with ${all ? "all your" : day === null ? "your" : `${DAY_LONG[day]}'s`} classes`}
          class="h-full w-full"
        />
      {:else if campus.status === "error"}
        <p class="p-6 text-body-2 text-ink" role="alert">Couldn't load the campus map. {campus.error}</p>
      {:else}
        <Skeleton variant="block" class="h-full w-full rounded-none" />
      {/if}
    </div>

    <!-- Positioned, so the links' text for screen readers scrolls with the list instead of standing past the
         dialog's edge, where it would give the dialog room to be scrolled. -->
    <div class="relative flex flex-col gap-4 px-5 pt-3 pb-5 sm:px-6 lg:overflow-y-auto">
      {#if campus.value === undefined && campus.status !== "error"}
        <Skeleton variant="text" lines={4} />
      {:else if mode === "classes" && view.placed.length === 0}
        <p class="text-body-2 text-muted">
          Add courses and choose their sections to see where they meet and the walks between them.
        </p>
      {:else if mode === "classes" && week.length === 0 && !all}
        <p class="text-body-2 text-muted">None of this schedule's sections has a set meeting time.</p>
      {:else if mode === "finals" && registrar.status === "loading" && registrar.value === undefined}
        <Skeleton variant="text" lines={3} />
      {:else if mode === "finals" && groups.length === 0}
        <p class="text-body-2 text-muted">
          {registrar.status === "error"
            ? `Couldn't load the final exam schedule. ${registrar.error ?? ""}`
            : registrar.value === null
              ? `The registrar hasn't published the ${term.meta.name} final exam schedule.`
              : "No final exams are listed for this schedule's courses."}
        </p>
      {:else}
        {#if mode === "classes" && !located}
          <div class="flex flex-wrap items-center gap-3 rounded-field bg-warn-bg px-3 py-2.5 text-body-2 text-ink" role="note">
            {#if session.signedIn}
              <p class="min-w-0 flex-1">
                Rooms aren't announced for these classes yet, so there are no walks to show.
              </p>
            {:else}
              <p class="min-w-0 flex-1">Sign in with your CMU account to see rooms and the walks between them.</p>
              <Button size="sm" variant="primary" icon={LogIn} onclick={() => session.signIn()}>Sign in</Button>
            {/if}
          </div>
        {/if}
        {#each groups as group (group.key)}
          <section aria-label={group.title}>
            <h3 class="text-heading-6 text-strong">{group.title}</h3>
            <p class="text-label-md font-normal text-muted">{group.summary}</p>
            <ol class="mt-2 flex flex-col">
              {#each group.plan.stops as stop (stop.key)}
                {@const leg = legInto.get(stop.key)}
                {#if leg}{@render legRow(leg)}{/if}
                {@render stopRow(stop)}
              {/each}
            </ol>
          </section>
        {/each}
        {#if legs.length > 0 && !indoors}
          <p class="text-label-md font-normal text-muted">
            Times are estimates of a steady walk from room to room. They follow outdoor paths and allow for stairs and
            corridors, but don't know the shortcuts through buildings.
            <a href="https://cmumaps.com" target="_blank" rel="noopener" class="text-accent-ink underline underline-offset-2"
              >CMU Maps</a
            > has those.
          </p>
        {/if}
      {/if}
    </div>
  </div>
</Dialog>
