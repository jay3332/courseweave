<script lang="ts">
  import { Calendar, ChevronDown, Clock, ExternalLink, LockKeyhole, Star } from "@lucide/svelte";
  import { getSession } from "$lib/components/shell/session";
  import Button from "$lib/components/ui/Button.svelte";
  import Chip from "$lib/components/ui/Chip.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Tooltip from "$lib/components/ui/Tooltip.svelte";
  import { COURSE_RATING_HELP, fceSample } from "./fce-sample";
  import { instructorSlug } from "$lib/core/data";
  import { departmentName } from "$lib/core/departments";
  import { formatHours, formatRating } from "$lib/core/fce";
  import type { Course } from "$lib/core/types";
  import { termLabel } from "$lib/core/requisites";
  import { coursePath, coursesPath, instructorPath } from "$lib/core/routes";
  import { catalogIndex, courseDetails, courseFce, fceSummary, offeredTerms, teachersByTerm } from "./data.svelte";
  import { aggregateFce, selectFceRows } from "./fce-aggregate";
  import { fceOptions } from "./fce-options.svelte";
  import FceAggregate from "./FceAggregate.svelte";
  import FceTable from "./FceTable.svelte";
  import FriendsTaking from "./FriendsTaking.svelte";
  import RequisiteSummary from "./RequisiteSummary.svelte";
  import SaveButton from "./SaveButton.svelte";

  let {
    course,
    termId,
    offered: offeredProp,
    href: hrefProp,
    expanded = $bindable(false),
    headingLevel = 2,
    class: className = "",
  }: {
    /** The course as a semester lists it, or a section-less course from the all-semesters view. */
    course: Course;
    /** The semester the card describes at first; its select switches to another semester offering the course. */
    termId: string;
    /** Semesters offering it, newest first; defaults to the offerings document plus `termId`. */
    offered?: readonly string[];
    /** Where the title links; defaults to the course page for the card's semester. */
    href?: string;
    /** Shows the full description and the FCE aggregate and table. */
    expanded?: boolean;
    headingLevel?: 2 | 3;
    class?: string;
  } = $props();

  const session = getSession();
  const id = $props.id();

  let chosenTerm = $state<string | null>(null);
  const cardTerm = $derived(chosenTerm ?? termId);
  const terms = $derived.by((): readonly string[] => {
    if (offeredProp !== undefined) return offeredProp;
    const list = offeredTerms(course.id) ?? [];
    return list.includes(termId) ? list : [termId, ...list];
  });
  const termOptions = $derived(terms.map((term) => ({ value: term, label: termLabel(term) })));

  const entry = $derived(catalogIndex().value?.courses[course.id]);
  const details = $derived(courseDetails(course.id));
  const description = $derived(details.value?.description);
  const website = $derived(details.value?.website);
  const hasCoreqs = $derived(entry?.coreqs.some((other) => other !== course.id) ?? false);

  // Who teaches it in the card's semester: the listing's own instructors, or, for another semester (and the
  // all-semesters view's listing, which has no sections), the teaching document's. Member data, so signed out
  // there's nothing to show.
  const signedIn = $derived(session.status === "signed-in");
  const ownListing = $derived(cardTerm === termId && course.sections.length > 0);
  const teachers = $derived(signedIn && !ownListing ? teachersByTerm() : null);
  const instructors = $derived.by((): readonly string[] | null => {
    if (!signedIn) return null;
    if (ownListing) return course.instructors;
    if (teachers?.status !== "ready") return null;
    return teachers.value?.get(cardTerm)?.get(course.id) ?? [];
  });
  // Up to three names; more, two and how many others.
  const named = $derived(instructors === null ? [] : instructors.length > 3 ? instructors.slice(0, 2) : instructors);

  const units = $derived.by(() => {
    if (course.units !== null) return `${course.units} ${course.units === 1 ? "unit" : "units"}`;
    if (entry?.unitsMax !== undefined) return `${entry.units ?? 0}\u2013${entry.unitsMax} units`;
    return "Variable units";
  });

  // The course's recent FCE averages, which can differ from the aggregate below over the semesters chosen.
  const fce = $derived(fceSummary());
  const stats = $derived(fce.value?.courses.get(course.id));
  const hours = $derived(stats?.hours ?? null);
  const rating = $derived(stats?.courseRate ?? null);
  // How many evaluations the hours and rating average, in their tooltips.
  const sample = $derived(stats ? fceSample(stats.responses, stats.terms) : "");

  const rows = $derived(expanded && session.status === "signed-in" ? courseFce(course.id) : null);
  const selected = $derived(rows?.value ? selectFceRows(rows.value, fceOptions.value) : []);
  const aggregate = $derived(aggregateFce(selected));

  const pageHref = $derived(coursePath(course.code, cardTerm));
  const href = $derived(hrefProp ?? pageHref);
  const deptHref = $derived(coursesPath(cardTerm) + `${cardTerm ? "&" : "?"}dept=${encodeURIComponent(course.dept)}`);
</script>

<article
  class="course-card rounded-card border border-pressed bg-surface px-4 py-5 text-ink sm:px-9 sm:py-[30px] {className}"
  aria-labelledby="{id}-title"
>
  <div class="head">
    <svelte:element this={`h${headingLevel}`} id="{id}-title" class="title min-w-0 text-heading-5">
      <a
        {href}
        data-course-preview="off"
        class="rounded-tag hover:underline hover:decoration-line-strong hover:underline-offset-4"
      >
        <span class="tabular mr-1.5 font-bold sm:mr-2">{course.code}</span>{course.title}
      </a>
    </svelte:element>

    <p class="units pl-1 text-right text-heading-5 whitespace-nowrap @2xl:pl-0 @2xl:text-left">{units}</p>

    <!-- The bottom margin keeps the button from making a one-line title's row taller than the title. -->
    <SaveButton courseId={course.id} class="[grid-area:star] -mt-1.5 -mr-2 -mb-2 self-start justify-self-end" />

    <!-- The left column of a wide card. A narrow card lays these lines out with the rest. -->
    <div class="main contents @2xl:flex @2xl:min-w-0 @2xl:flex-col @2xl:gap-1">
      {#if course.dept || course.level === "G"}
        <p class="dept flex min-w-0 items-baseline gap-1 text-heading-6 text-muted">
          {#if course.dept}
            <!-- The department's name is the link to its courses. The link truncates rather than the line, so its
                 focus ring isn't clipped. -->
            <a
              href={deptHref}
              title="All {departmentName(course.dept)} courses"
              class="min-w-0 truncate rounded-tag underline decoration-line-strong underline-offset-2 hover:text-accent-ink"
              >{departmentName(course.dept)}</a
            >
          {/if}
          {#if course.level === "G"}<span class="shrink-0 text-label-md">&middot; Graduate</span>{/if}
        </p>
      {/if}

      {#if website}
        <div class="links flex">
          <Chip tone="soft" icon={ExternalLink} href={website}>Course Website</Chip>
        </div>
      {/if}

      <dl class="reqs flex min-w-0 flex-col gap-x-10 gap-y-1 @2xl:flex-row @2xl:flex-wrap">
        {#if signedIn}
          <div class="flex min-w-0 items-baseline gap-2 @2xl:basis-full">
            <dt class="shrink-0 text-body-1 font-semibold">
              {instructors !== null && instructors.length === 1 ? "Instructor:" : "Instructors:"}
            </dt>
            <dd class="min-w-0 text-body-1">
              {#if teachers?.status === "loading"}
                <span class="inline-block h-4 w-32 animate-pulse rounded-tag bg-line" aria-hidden="true"></span>
              {:else if instructors !== null && instructors.length > 0}
                <!-- Separators are strings: Svelte trims the whitespace at the edges of each item. -->
                {#each named as name, n (name)}{n > 0 ? ", " : ""}<a
                    href={instructorPath(instructorSlug(name), cardTerm)}
                    class="underline decoration-line-strong underline-offset-2 hover:text-accent-ink">{name}</a
                  >{/each}{#if instructors.length > named.length}{" and "}<a
                    href={pageHref}
                    data-course-preview="off"
                    class="text-muted hover:text-ink hover:underline">{instructors.length - named.length} more</a
                  >{/if}
              {:else if instructors !== null}
                <span class="text-muted">TBA</span>
              {/if}
            </dd>
          </div>
        {/if}
        <div class="flex min-w-0 items-center gap-2">
          <dt class="shrink-0 text-body-1 font-semibold">Prerequisites:</dt>
          <dd class="min-w-0"><RequisiteSummary courseId={course.id} termId={cardTerm} kind="prereqs" /></dd>
        </div>
        {#if hasCoreqs}
          <div class="flex min-w-0 items-center gap-2">
            <dt class="shrink-0 text-body-1 font-semibold">Corequisites:</dt>
            <dd class="min-w-0"><RequisiteSummary courseId={course.id} termId={cardTerm} kind="coreqs" /></dd>
          </div>
        {/if}
      </dl>
    </div>

    <!-- FCE hours and course rating: one line on a narrow card, a row each in a wide card's right column. How many
         evaluations they average shows on hover. -->
    <div class="fce flex flex-wrap items-center gap-x-4 gap-y-1 text-heading-6 @2xl:flex-col @2xl:items-start">
      <div class="flex items-center gap-1.5 @2xl:gap-2">
        <Clock aria-hidden="true" class="size-5 shrink-0 @2xl:block @2xl:size-6 {hours === null ? 'hidden' : ''}" />
        {#if fce.status === "loading"}
          <span class="inline-block h-4 w-24 animate-pulse rounded-tag bg-line" aria-hidden="true"></span>
        {:else if fce.status === "signin" || fce.status === "forbidden"}
          <button
            type="button"
            onclick={() => session.signIn()}
            class="inline-flex items-center gap-1 rounded-tag text-body-2 text-muted hover:text-ink"
            title="FCE hours and course ratings are for CMU students. Sign in to see them."
          >
            <LockKeyhole aria-hidden="true" class="size-3.5" />Sign in for hours
          </button>
        {:else if hours === null}
          <span class="text-body-2 text-muted">No FCE hours</span>
        {:else}
          <Tooltip text={sample}>
            {#snippet trigger(props)}
              <span {...props} class="whitespace-nowrap"
                ><span class="tabular">{formatHours(hours)}</span>
                <span class="text-muted">hrs/week</span><span class="sr-only">, {sample}</span></span
              >
            {/snippet}
          </Tooltip>
        {/if}
      </div>
      {#if fce.status === "loading" && signedIn}
        <!-- Holds the rating's row of a wide card, so the semester under it doesn't move when the FCEs arrive. -->
        <div class="hidden items-center gap-2 @2xl:flex" aria-hidden="true">
          <Star class="size-6 shrink-0 fill-current p-0.5" />
          <span class="inline-block h-4 w-16 animate-pulse rounded-tag bg-line"></span>
        </div>
      {:else if rating !== null}
        <div class="flex items-center gap-1.5 @2xl:gap-2">
          <Star aria-hidden="true" class="size-5 shrink-0 fill-current @2xl:size-6 @2xl:p-0.5" />
          <Tooltip text={`${COURSE_RATING_HELP}\n${sample}`}>
            {#snippet trigger(props)}
              <span {...props} class="whitespace-nowrap"
                ><span class="tabular">{formatRating(rating)}</span>
                <span class="text-muted">of 5</span><span class="sr-only"> course rating, {sample}</span></span
              >
            {/snippet}
          </Tooltip>
        </div>
      {/if}
    </div>

    <div class="term flex items-center gap-2">
      <Calendar aria-hidden="true" class="size-6 shrink-0" />
      {#if termOptions.length > 1}
        <Select
          variant="compact"
          label="Semester for {course.code}"
          options={termOptions}
          bind:value={() => cardTerm, (next) => (chosenTerm = next)}
          class="w-[9.5rem]"
        />
      {:else if termOptions.length === 1}
        <span class="text-body-2">{termOptions[0]?.label}</span>
      {:else}
        <span class="text-body-2 text-muted">Not offered recently</span>
      {/if}
      <FriendsTaking courseId={course.id} termId={cardTerm} class="ml-auto" />
    </div>
  </div>

  <div id="{id}-more" class="mt-3">
    {#if details.status === "loading"}
      <div class="flex flex-col gap-2" aria-hidden="true">
        <span class="h-4 w-full animate-pulse rounded-tag bg-line"></span>
        <span class="h-4 w-11/12 animate-pulse rounded-tag bg-line"></span>
        <span class="h-4 w-2/3 animate-pulse rounded-tag bg-line"></span>
      </div>
    {:else if description}
      <p class="text-body-1 text-ink {expanded ? '' : 'line-clamp-5 sm:line-clamp-4'}">{description}</p>
    {:else}
      <p class="text-body-2 text-muted">No description in the course catalog.</p>
    {/if}

    {#if expanded}
      <div class="mt-5 flex flex-col gap-3">
        {#if session.status !== "signed-in"}
          <div
            class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-surface-2 px-4 py-3 text-body-2 text-ink"
          >
            <LockKeyhole aria-hidden="true" class="size-4 shrink-0 text-muted" />
            <span class="min-w-0 flex-1">Sign in with your CMU account to see course evaluations.</span>
            <Button size="sm" variant="primary" onclick={() => session.signIn()}>Sign in</Button>
          </div>
        {:else if rows === null || rows.status === "loading"}
          <div class="h-24 animate-pulse rounded-card bg-surface-2" aria-label="Loading course evaluations"></div>
        {:else if rows.status === "error"}
          <p class="text-body-2 text-danger">Couldn't load course evaluations: {rows.error}</p>
        {:else if (rows.value ?? []).length === 0}
          <p class="rounded-card bg-surface-2 px-4 py-3 text-body-2 text-muted">
            No course evaluations for {course.code} yet.
          </p>
        {:else}
          <FceAggregate {aggregate} />
          <FceTable rows={selected} caption="Course evaluations for {course.code}" />
        {/if}
      </div>
    {/if}
  </div>

  <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls="{id}-more"
      onclick={() => (expanded = !expanded)}
      class="-ml-3 inline-flex h-10 items-center gap-2 rounded-full pr-4 pl-3 text-body-1 text-muted hover:bg-hover hover:text-ink"
    >
      <ChevronDown aria-hidden="true" class="size-5 transition-transform {expanded ? 'rotate-180' : ''}" />
      {expanded ? "Show less" : "Show more"}
    </button>
    {#if expanded}
      <a href={pageHref} data-course-preview="off" class="text-body-2 text-accent-ink underline-offset-4 hover:underline">
        Sections, requisites and syllabi
      </a>
    {/if}
  </div>
</article>

<style>
  .course-card {
    container: course-card / inline-size;
  }

  /* Narrow: the title, units and star, then a line each for the department, the FCE numbers, the course's links, its
     requisites and the semester. */
  .head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-areas: "title units star";
    column-gap: 12px;
    row-gap: 6px;
    align-items: center;
  }

  /* The unit count sits on the title's last line and shares its baseline, however many lines the title takes. `end`
     is for browsers without `last baseline`: the two are set in the same type, so their last lines still meet. */
  .title,
  .units {
    align-self: end;
    align-self: last baseline;
  }

  .title {
    grid-area: title;
  }

  .units {
    grid-area: units;
  }

  .dept,
  .fce,
  .links,
  .reqs,
  .term {
    grid-column: 1 / -1;
  }

  /* The FCE numbers come right under the department, ahead of the lines before them in the document. */
  .dept {
    order: 1;
  }

  .fce {
    order: 2;
  }

  .links,
  .reqs,
  .term {
    order: 3;
  }

  /* Wide: two columns under the title, the department, links and requisites beside the FCE numbers and the semester.
     The last row is the flexible one, so a left column taller than the right leaves the semester under the FCE rows
     instead of spreading them apart. */
  @container course-card (min-width: 42rem) {
    .head {
      grid-template-columns: minmax(0, 1.75fr) minmax(12.5rem, 1fr) auto;
      grid-template-rows: auto auto 1fr;
      grid-template-areas:
        "title units star"
        "main fce star"
        "main term term";
      column-gap: 24px;
      row-gap: 4px;
    }

    .main,
    .fce,
    .term {
      align-self: start;
    }

    .main {
      grid-area: main;
    }

    .fce {
      grid-area: fce;
    }

    .term {
      grid-area: term;
    }
  }
</style>
