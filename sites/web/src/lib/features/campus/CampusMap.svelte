<!--
  The campus, drawn from core/campus: streets, paths and every building, with numbered markers on buildings (classes,
  exams) and walks along the paths (./map-types.ts). It is drawn here as SVG, with no map library and no tiles, so it
  asks no other site for anything and follows the app's theme. ./map-view.ts has the sums for panning and zooming.

  The streets, paths and buildings are in one group that is moved and scaled as a whole, so a drag changes a
  transform and nothing else. Labels and markers keep their size on screen: they sit in layers that are only moved,
  at positions worked out again when the scale changes.
-->
<script lang="ts">
  import { Maximize, Minus, Plus } from "@lucide/svelte";
  import { untrack } from "svelte";
  import IconButton from "$lib/components/ui/IconButton.svelte";
  import { findBuilding, WAY, type Box, type Building, type Campus, type Point } from "$lib/core/campus/campus";
  import { colorIndex } from "$lib/core/colors";
  import type { MapPin, MapRoute } from "./map-types";
  import {
    between,
    boxAround,
    centeredOn,
    centerOf,
    contains,
    fitBox,
    keepInside,
    panBy,
    placeLabels,
    union,
    zoomAbout,
    type LabelBox,
    type View,
  } from "./map-view";

  let {
    campus,
    pins = [],
    routes = [],
    selected = null,
    onselect,
    fitKey,
    label,
    class: className = "",
  }: {
    campus: Campus;
    pins?: MapPin[];
    routes?: MapRoute[];
    /** The id of the route or pin to emphasize; the rest recede. */
    selected?: string | null;
    /** A route or pin was clicked or activated by keyboard; null for empty map space. */
    onselect?: (id: string | null) => void;
    /** When this changes, the view fits its pins and routes again (a new day, another schedule). */
    fitKey?: string;
    /** Accessible name of the map. */
    label: string;
    /** Sets the map's size: it fills the box this gives it. */
    class?: string;
  } = $props();

  /** A marker's width on screen, and the room each takes in a row of them. */
  const PIN = 24;
  const PIN_PITCH = PIN + 3;
  const PINS_A_ROW = 4;
  const LABEL_HEIGHT = 13;
  /** Routes are drawn in this order, so the ones that matter most end up on top. */
  const TONE_ORDER = { quiet: 0, ok: 1, tight: 2, late: 3 } as const;
  const hintId = $props.id();

  let root = $state<HTMLDivElement>();
  let width = $state(0);
  let height = $state(0);
  let view = $state.raw<View>({ scale: 1, x: 0, y: 0 });
  /** The first view is set, so the map can show. */
  let ready = $state(false);
  let dragging = $state(false);

  // Read apart from the view, so what depends only on the scale (labels, markers, line widths) is left alone by a
  // drag.
  const scale = $derived(view.scale);
  const shift = $derived(`translate(${(-view.x * view.scale).toFixed(2)} ${(-view.y * view.scale).toFixed(2)})`);
  const world = $derived(`${shift} scale(${scale})`);

  // --- What is drawn ------------------------------------------------------------------------------------------------

  function trace(points: readonly Point[], close = false): string {
    let d = "";
    for (const [i, [x, y]] of points.entries()) d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    return close ? `${d}Z` : d;
  }

  /** Every way of the given kinds as one path. Built once for a campus: it is a long string. */
  function ways(kinds: readonly number[]): string {
    let d = "";
    for (const way of campus.ways) {
      if (!kinds.includes(way.kind)) continue;
      d += trace(way.points.map((i): Point => [campus.points[2 * i] ?? 0, campus.points[2 * i + 1] ?? 0]));
    }
    return d;
  }

  const ground = $derived({
    streets: ways([WAY.street, WAY.noWalk]),
    service: ways([WAY.service]),
    paths: ways([WAY.path, WAY.steps]),
  });
  const shapes = $derived(
    campus.buildings.map((building) => ({
      building,
      d: building.outlines.map((ring) => trace(ring, true)).join(""),
    })),
  );

  /** The markers by building. Buildings off the paths' area (a campus elsewhere) are left to the list beside the map. */
  const groups = $derived.by(() => {
    const byBuilding = new Map<Building, MapPin[]>();
    for (const pin of pins) {
      const building = findBuilding(campus, pin.building);
      if (building === undefined || !contains(campus.bounds, building.at)) continue;
      byBuilding.set(building, [...(byBuilding.get(building) ?? []), pin]);
    }
    return byBuilding;
  });

  /** A building with markers takes the color of its first one that has a color. */
  function tint(building: Building): string | undefined {
    const list = groups.get(building);
    if (list === undefined) return undefined;
    const color = list.find((pin) => pin.color !== null)?.color;
    return color === undefined || color === null ? undefined : `--course: var(--c${colorIndex(color)})`;
  }

  /** The rows a building's markers make, and how tall they are together. */
  function rowsOf(count: number): number {
    return Math.ceil(count / PINS_A_ROW);
  }

  /** Markers, where they go at this scale (before the map's shift): side by side on their building, in rows of four. */
  const markers = $derived.by(() => {
    const out: { pin: MapPin; x: number; y: number }[] = [];
    const order = new Map(pins.map((pin, i) => [pin, i]));
    for (const [building, list] of groups) {
      const rows = rowsOf(list.length);
      for (const [i, pin] of list.entries()) {
        const row = Math.floor(i / PINS_A_ROW);
        const inRow = Math.min(PINS_A_ROW, list.length - row * PINS_A_ROW);
        out.push({
          pin,
          x: building.at[0] * scale + ((i % PINS_A_ROW) - (inRow - 1) / 2) * PIN_PITCH,
          y: building.at[1] * scale + (row - (rows - 1) / 2) * PIN_PITCH,
        });
      }
    }
    // In the order the page gave them, so the keyboard goes through them as numbered.
    return out.toSorted((a, b) => (order.get(a.pin) ?? 0) - (order.get(b.pin) ?? 0));
  });

  /** Buildings in the order their labels get room: ones with markers, then the mapped halls, then by size. */
  const byImportance = $derived.by(() => {
    const area = (b: Building): number => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]);
    return campus.buildings.toSorted(
      (a, b) =>
        Number(groups.has(b)) - Number(groups.has(a)) ||
        Number(b.floors.length > 0) - Number(a.floors.length > 0) ||
        area(b) - area(a),
    );
  });

  /**
   * The building codes to show at this scale. A building with markers always has its code, under them. Any other
   * building gets it once the building is about as big on screen as the code, and only where it clears the labels and
   * markers already there, so zooming in brings more of them out.
   */
  const labels = $derived.by(() => {
    const taken: LabelBox[] = [];
    const candidates: (LabelBox & { building: Building; always: boolean })[] = [];
    for (const building of byImportance) {
      const list = groups.get(building);
      const x = building.at[0] * scale;
      const y = building.at[1] * scale;
      const labelWidth = building.code.length * 7.2 + 4;
      if (list !== undefined) {
        const block = {
          x,
          y,
          width: Math.min(list.length, PINS_A_ROW) * PIN_PITCH,
          height: rowsOf(list.length) * PIN_PITCH,
        };
        taken.push(block);
        candidates.push({
          building,
          always: true,
          x,
          y: y + block.height / 2 + LABEL_HEIGHT / 2 + 1,
          width: labelWidth,
          height: LABEL_HEIGHT,
        });
        continue;
      }
      const across = (building.box[2] - building.box[0]) * scale;
      const down = (building.box[3] - building.box[1]) * scale;
      if (across < labelWidth || down < LABEL_HEIGHT) continue;
      candidates.push({ building, always: false, x, y, width: labelWidth, height: LABEL_HEIGHT });
    }
    return placeLabels(candidates, taken);
  });

  /** Is the emphasized thing a route or a marker of this map (not something the map isn't showing)? */
  const emphasis = $derived(
    selected !== null && (routes.some((r) => r.id === selected) || pins.some((p) => p.id === selected))
      ? selected
      : null,
  );

  const lines = $derived(
    routes
      .map((route) => ({ route, d: trace(route.points) }))
      .toSorted(
        (a, b) =>
          Number(a.route.id === emphasis) - Number(b.route.id === emphasis) ||
          TONE_ORDER[a.route.tone] - TONE_ORDER[b.route.tone],
      ),
  );

  // Streets and paths have a width in meters, so they grow as the map zooms in, within what still reads as a line.
  const widths = $derived(
    [
      `--w-street: ${Math.min(18, Math.max(1.5, 9 * scale)).toFixed(2)}px`,
      `--w-service: ${Math.min(8, Math.max(1, 4 * scale)).toFixed(2)}px`,
      `--w-path: ${Math.min(2.5, Math.max(0.75, 1.6 * scale)).toFixed(2)}px`,
    ].join("; "),
  );

  // --- The view -----------------------------------------------------------------------------------------------------

  /** The main campus: the box around the buildings CMU Maps has floors for. */
  const home = $derived(
    campus.buildings.reduce<Box | null>((box, b) => (b.floors.length > 0 ? union(box, b.box) : box), null) ??
      campus.bounds,
  );

  /** What the view fits: the buildings with markers and the routes, or the main campus when there are none. */
  const subject = $derived.by(() => {
    let box: Box | null = null;
    for (const building of groups.keys()) box = union(box, building.box);
    for (const route of routes) {
      box = union(box, boxAround(route.points.filter((point) => contains(campus.bounds, point, 100))));
    }
    return box ?? home;
  });

  function size(): { width: number; height: number } {
    return { width, height };
  }

  function fitted(): View {
    return fitBox(subject, size(), { padding: width < 480 ? 36 : 52 });
  }

  let frame = 0;
  /** The student hasn't moved the map since it last fitted, so it goes on fitting as its box or its markers change. */
  let untouched = true;
  let last: { key: string | undefined; subject: string; width: number; height: number } | null = null;

  function show(next: View): void {
    cancelAnimationFrame(frame);
    view = next;
  }

  /** Moves the view through `at(0)` to `at(1)` over a quarter of a second; at once for reduced motion. */
  function fly(at: (t: number) => View): void {
    cancelAnimationFrame(frame);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      view = at(1);
      return;
    }
    const began = performance.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - began) / 240);
      view = at(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function flyTo(to: View): void {
    const from = view;
    const box = size();
    fly((t) => between(from, to, t, box));
  }

  function fit(): void {
    untouched = true;
    flyTo(fitted());
  }

  /** The student's own move: the campus stays in view, and the map stops fitting itself. */
  function move(next: View): void {
    untouched = false;
    show(keepInside(next, size(), campus.bounds));
  }

  /** Zooms about a pixel of the map (its middle by default), gliding when `glide` is set. */
  function zoom(factor: number, pixel: Point = [width / 2, height / 2], glide = false): void {
    const from = view;
    const at = (t: number): View => keepInside(zoomAbout(from, pixel, from.scale * factor ** t), size(), campus.bounds);
    untouched = false;
    if (glide) fly(at);
    else show(at(1));
  }

  // Fits the view when the map first has a size and whenever fitKey changes. Between those, an untouched map follows
  // its markers and its box; a map the student has moved keeps what is in its middle when its box changes size.
  $effect(() => {
    const key = fitKey;
    const box = subject.map((n) => n.toFixed(1)).join(",");
    if (width === 0 || height === 0) return;
    untrack(() => {
      if (last === null) {
        show(fitted());
        ready = true;
      } else if (key !== last.key) fit();
      else if (untouched) {
        if (box !== last.subject) flyTo(fitted());
        else if (width !== last.width || height !== last.height) show(fitted());
      } else if (width !== last.width || height !== last.height) {
        const middle = centerOf(view, { width: last.width, height: last.height });
        show(keepInside(centeredOn(middle, view.scale, size()), size(), campus.bounds));
      }
      last = { key, subject: box, width, height };
    });
  });

  $effect(() => () => cancelAnimationFrame(frame));

  // --- Input --------------------------------------------------------------------------------------------------------

  const pointers = new Map<number, Point>();
  /** A drag or a pinch: the view and the pointers' middle and spread when it began, and whether it has moved yet. */
  let gesture: { from: View; at: Point; spread: number; moved: boolean } | null = null;
  /** The click that ends a drag isn't a click on what the pointer happens to be over. */
  let swallow = false;

  function local(event: { clientX: number; clientY: number }): Point {
    const rect = root?.getBoundingClientRect();
    return [event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0)];
  }

  function onControl(event: Event): boolean {
    return event.target instanceof Element && event.target.closest("[data-map-control]") !== null;
  }

  /** The middle of the first two pointers and how far apart they are (0 for one pointer). */
  function hold(): { at: Point; spread: number } {
    const [a = [0, 0] as Point, b] = [...pointers.values()];
    if (b === undefined) return { at: a, spread: 0 };
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], spread: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  }

  function onpointerdown(event: PointerEvent): void {
    if ((event.pointerType === "mouse" && event.button !== 0) || onControl(event)) return;
    cancelAnimationFrame(frame);
    if (pointers.size === 0) {
      swallow = false;
      gesture = null;
    }
    pointers.set(event.pointerId, local(event));
    gesture = { from: view, ...hold(), moved: gesture?.moved ?? false };
  }

  function onpointermove(event: PointerEvent): void {
    if (gesture === null || !pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, local(event));
    const now = hold();
    if (!gesture.moved) {
      const far = Math.hypot(now.at[0] - gesture.at[0], now.at[1] - gesture.at[1]) > 4;
      if (!far && Math.abs(now.spread - gesture.spread) <= 4) return;
      gesture.moved = true;
      dragging = true;
    }
    // Keeps the drag going past the map's edge, and through anything redrawn under the pointer.
    if (root?.hasPointerCapture(event.pointerId) === false) {
      try {
        root.setPointerCapture(event.pointerId);
      } catch {
        // A pointer that's already gone.
      }
    }
    let next = panBy(gesture.from, now.at[0] - gesture.at[0], now.at[1] - gesture.at[1]);
    if (gesture.spread > 0 && now.spread > 0) {
      next = zoomAbout(next, now.at, (gesture.from.scale * now.spread) / gesture.spread);
    }
    move(next);
  }

  function onpointerup(event: PointerEvent): void {
    if (!pointers.delete(event.pointerId) || gesture === null) return;
    if (pointers.size > 0) {
      // One finger of a pinch lifted: the other goes on dragging from here.
      gesture = { from: view, ...hold(), moved: gesture.moved };
      return;
    }
    if (gesture.moved) {
      swallow = true;
      setTimeout(() => (swallow = false), 300);
    }
    gesture = null;
    dragging = false;
  }

  function onclickcapture(event: MouseEvent): void {
    if (!swallow) return;
    swallow = false;
    event.stopPropagation();
    event.preventDefault();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = 80;
    if (event.key === "ArrowLeft") move(panBy(view, step, 0));
    else if (event.key === "ArrowRight") move(panBy(view, -step, 0));
    else if (event.key === "ArrowUp") move(panBy(view, 0, step));
    else if (event.key === "ArrowDown") move(panBy(view, 0, -step));
    else if (event.key === "+" || event.key === "=") zoom(1.4, undefined, true);
    else if (event.key === "-" || event.key === "_") zoom(1 / 1.4, undefined, true);
    else if (event.key === "0") fit();
    else return;
    event.preventDefault();
  }

  function activate(event: KeyboardEvent, id: string): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onselect?.(id);
  }

  // The wheel zooms about the pointer. It has to be able to stop the page scrolling, which a listener set in the
  // markup can't promise.
  $effect(() => {
    const el = root;
    if (el === undefined) return;
    const onwheel = (event: WheelEvent): void => {
      if (onControl(event)) return;
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      // A trackpad pinch arrives as a wheel with ctrl held, in much smaller steps.
      const factor = Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002));
      zoom(Math.min(1.5, Math.max(1 / 1.5, factor)), local(event));
    };
    el.addEventListener("wheel", onwheel, { passive: false });
    return () => el.removeEventListener("wheel", onwheel);
  });
</script>

<!-- The map takes focus so the keyboard can move it; its markers and routes are buttons of their own. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={root}
  bind:clientWidth={width}
  bind:clientHeight={height}
  role="group"
  aria-label={label}
  aria-describedby={hintId}
  tabindex="0"
  class="campus-map relative touch-none overflow-hidden rounded-card border border-line select-none focus-visible:-outline-offset-2 {dragging
    ? 'cursor-grabbing'
    : 'cursor-grab'} {className}"
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  {onclickcapture}
  {onkeydown}
>
  <p id={hintId} class="sr-only">
    Drag to move the map. With the keyboard: arrow keys move it, plus and minus zoom, and 0 shows everything again.
  </p>

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <svg
    class="block size-full {ready ? '' : 'invisible'}"
    style={widths}
    onclick={() => onselect?.(null)}
    ondblclick={(event) => zoom(event.shiftKey ? 1 / 1.8 : 1.8, local(event), true)}
  >
    <g transform={world} aria-hidden="true">
      <path d={ground.streets} class="way street" />
      <path d={ground.service} class="way service" />
      <path d={ground.paths} class="way path" />
      {#each shapes as shape (shape.building.code)}
        <path d={shape.d} class="building {groups.has(shape.building) ? 'marked' : ''}" style={tint(shape.building)}>
          <title>{shape.building.name} ({shape.building.code})</title>
        </path>
      {/each}
    </g>

    <g transform={shift} aria-hidden="true" class="pointer-events-none">
      {#each labels as item (item.building.code)}
        {#if !item.always}<text x={item.x} y={item.y} class="label">{item.building.code}</text>{/if}
      {/each}
    </g>

    <g transform={world} aria-hidden="true">
      {#each lines as { route, d } (route.id)}
        <g class="route tone-{route.tone} {route.id === emphasis ? 'chosen' : emphasis === null ? '' : 'receded'}">
          <path {d} class="halo" />
          <path {d} class="line" />
        </g>
      {/each}
    </g>

    <!-- What is clicked and focused: a wide unseen band along each route, in the order the page gave them. -->
    <g transform={world}>
      {#each routes as route (route.id)}
        <path
          d={trace(route.points)}
          class="hit"
          role="button"
          tabindex="0"
          aria-label={route.title}
          aria-pressed={route.id === emphasis}
          onclick={(event) => {
            event.stopPropagation();
            onselect?.(route.id);
          }}
          onkeydown={(event) => activate(event, route.id)}
        >
          <title>{route.title}</title>
        </path>
      {/each}
    </g>

    <!-- The codes of buildings with markers go over the routes, which start under them. -->
    <g transform={shift} aria-hidden="true" class="pointer-events-none">
      {#each labels as item (item.building.code)}
        {#if item.always}<text x={item.x} y={item.y} class="label marked">{item.building.code}</text>{/if}
      {/each}
    </g>
  </svg>

  <div
    class="pointer-events-none absolute top-0 left-0 {ready ? '' : 'invisible'}"
    style="transform: translate({(-view.x * view.scale).toFixed(2)}px, {(-view.y * view.scale).toFixed(2)}px)"
  >
    {#each markers as { pin, x, y } (pin.id)}
      <button
        type="button"
        class="pin {pin.id === emphasis
          ? 'chosen'
          : emphasis !== null && pins.some((p) => p.id === emphasis)
            ? 'receded'
            : ''}"
        style="left: {x.toFixed(1)}px; top: {y.toFixed(1)}px; {pin.color === null
          ? ''
          : `--course: var(--c${colorIndex(pin.color)})`}"
        title={pin.title}
        aria-label={pin.title}
        aria-pressed={pin.id === emphasis}
        onclick={() => onselect?.(pin.id)}
      >
        {pin.label}
      </button>
    {/each}
  </div>

  <div
    data-map-control
    role="group"
    aria-label="Zoom"
    class="absolute top-2 right-2 flex cursor-default flex-col rounded-field border border-line bg-surface shadow-popover"
  >
    <IconButton
      label="Zoom in"
      icon={Plus}
      size="sm"
      class="max-md:size-10"
      onclick={() => zoom(1.5, undefined, true)}
    />
    <IconButton
      label="Zoom out"
      icon={Minus}
      size="sm"
      class="max-md:size-10"
      onclick={() => zoom(1 / 1.5, undefined, true)}
    />
    <IconButton label="Fit the map" icon={Maximize} size="sm" class="max-md:size-10" onclick={fit} />
  </div>

  <p
    data-map-control
    class="absolute bottom-0 left-0 max-w-full cursor-default rounded-tr-tag bg-surface/85 px-1.5 py-0.5 text-label-sm text-muted"
  >
    Map data &copy;
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noopener"
      class="underline underline-offset-2 hover:text-ink">OpenStreetMap contributors</a
    >. Buildings:
    <a href="https://cmumaps.com" target="_blank" rel="noopener" class="underline underline-offset-2 hover:text-ink"
      >CMU Maps</a
    >
  </p>
</div>

<style>
  /* The map's own colors, all mixed from the theme's. Streets are lighter than the ground in the light theme, as on
     a printed map, and in the dark theme too, where the surface color would be darker than the ground. */
  .campus-map {
    --ground: var(--color-surface-2);
    --street: var(--color-surface);
    --lane: color-mix(in oklab, var(--color-line-strong) 42%, var(--ground));
    --block: color-mix(in oklab, var(--color-line-strong) 50%, var(--color-surface));
    --block-edge: var(--color-line-strong);
    background: var(--ground);
  }

  :global(.dark) .campus-map {
    --street: var(--color-line);
    --lane: color-mix(in oklab, var(--color-line-strong) 55%, var(--ground));
  }

  path {
    vector-effect: non-scaling-stroke;
  }

  .way {
    fill: none;
    stroke: var(--street);
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .street {
    stroke-width: var(--w-street);
  }

  .service {
    stroke-width: var(--w-service);
  }

  .path {
    stroke: var(--lane);
    stroke-width: var(--w-path);
  }

  .building {
    fill: var(--block);
    fill-rule: evenodd;
    stroke: var(--block-edge);
    stroke-width: 1px;
    stroke-linejoin: round;
  }

  .building.marked {
    fill: color-mix(in oklab, var(--course, var(--color-muted)) 34%, var(--color-surface));
    stroke: var(--course, var(--color-ink));
    stroke-width: 1.5px;
  }

  .label {
    fill: var(--color-ink);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-anchor: middle;
    dominant-baseline: central;
    paint-order: stroke;
    stroke: color-mix(in oklab, var(--color-surface) 70%, transparent);
    stroke-width: 3px;
    stroke-linejoin: round;
  }

  .label.marked {
    fill: var(--color-strong);
    font-weight: 700;
    stroke: var(--color-surface);
  }

  .route path,
  .hit {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .route.receded {
    opacity: 0.35;
  }

  .halo {
    stroke: var(--color-surface);
    stroke-width: 7.5px;
  }

  .line {
    stroke: var(--tone);
    stroke-width: 4px;
  }

  .chosen .halo {
    stroke-width: 10.5px;
  }

  .chosen .line {
    stroke-width: 6px;
  }

  .tone-ok {
    --tone: var(--color-accent);
  }

  .tone-tight {
    --tone: color-mix(in oklab, var(--color-warn) 55%, var(--c1));
  }

  .tone-late {
    --tone: var(--color-danger);
  }

  /* A walk nobody makes in one go: thin dots, no halo, so it stays behind the real ones. */
  .tone-quiet {
    --tone: var(--color-muted);
  }

  .tone-quiet .halo {
    stroke-width: 5px;
    opacity: 0.6;
  }

  .tone-quiet .line {
    stroke-width: 2.5px;
    stroke-dasharray: 1 6;
  }

  .tone-quiet.chosen .line {
    stroke-width: 3.5px;
  }

  .hit {
    stroke: transparent;
    stroke-width: 18px;
    pointer-events: stroke;
    cursor: pointer;
    outline: none;
  }

  .hit:focus-visible {
    stroke: color-mix(in oklab, var(--color-accent) 35%, transparent);
  }

  .pin {
    position: absolute;
    display: grid;
    width: 24px;
    height: 24px;
    margin: -12px 0 0 -12px;
    place-items: center;
    /* Flat: a thin edge in the surface color is all that sets a marker off from the map. */
    border: 1.5px solid var(--color-surface);
    border-radius: 9999px;
    /* The course's color, a step toward the text's opposite so the number reads on every hue in both themes. */
    background: color-mix(in oklab, var(--course, var(--color-muted)) 84%, var(--color-strong));
    color: var(--color-surface);
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    pointer-events: auto;
    transition:
      transform 120ms ease-out,
      opacity 120ms ease-out;
  }

  .pin:hover {
    transform: scale(1.12);
  }

  .pin.chosen {
    z-index: 1;
    transform: scale(1.2);
    outline: 2px solid var(--color-strong);
    outline-offset: 1px;
  }

  .pin.receded {
    opacity: 0.55;
  }

  @media (prefers-reduced-motion: reduce) {
    .pin {
      transition: none;
    }
  }
</style>
