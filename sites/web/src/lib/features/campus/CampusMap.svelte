<!--
  The campus, drawn from core/campus: streets, paths and every building, with numbered markers on buildings (classes,
  exams) and walks along the paths (./map-types.ts). It is drawn here as SVG, with no map library and no tiles, so it
  asks no other site for anything and follows the app's theme. ./map-view.ts has the sums for panning and zooming.

  The streets, paths and buildings are in one group that is moved and scaled as a whole, so a drag changes a
  transform and nothing else. Labels and markers keep their size on screen: they sit in layers that are only moved,
  at positions worked out again when the scale changes.

  For a signed-in student the page also hands it floor plans (core/campus/indoor.ts), one a building. Zoomed in far
  enough for rooms to read, a building with a plan is drawn as that floor: its rooms, the room a marker is in tinted,
  and the parts of a route that are on another floor of it drawn faint. A building with floors opens a floor
  switcher when clicked; the page decides which plans to load and pass.

  A marker under the mouse, holding the keyboard's focus or just tapped shows its details in a tooltip: one panel
  for the whole map, in the page's top layer so the map's edge doesn't cut it off.
-->
<script lang="ts">
  import { Maximize, Minus, Plus, X } from "@lucide/svelte";
  import { untrack } from "svelte";
  import { hidePanel, place, showPanel } from "$lib/components/ui/floating";
  import IconButton from "$lib/components/ui/IconButton.svelte";
  import { panelSurface } from "$lib/components/ui/styles";
  import { findBuilding, WAY, type Box, type Building, type Campus, type Point } from "$lib/core/campus/campus";
  import { buildingOf, type FloorPlan, type RoomKind } from "$lib/core/campus/indoor";
  import { colorIndex } from "$lib/core/colors";
  import type { MapPin, MapRoute } from "./map-types";
  import {
    between,
    boxAround,
    centeredOn,
    centerOf,
    clusterNear,
    contains,
    fitBox,
    floorChanges,
    keepInside,
    levelOf,
    overlaps,
    panBy,
    placeLabels,
    runsOf,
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
    plans = [],
    building: picked = null,
    onbuilding,
    onfloor,
    follow = false,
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
    /** Floor plans to draw inside their buildings: at most one a building. */
    plans?: FloorPlan[];
    /** The building whose floors are being chosen among: its floor switcher shows. */
    building?: string | null;
    /** A building that has floors was clicked; null when the switcher is closed. */
    onbuilding?: (code: string | null) => void;
    /** A floor was picked in the switcher. */
    onfloor?: (building: string, level: string) => void;
    /** Move the view to the selected marker or route whenever `selected` changes to one. */
    follow?: boolean;
    /** Sets the map's size: it fills the box this gives it. The map has no frame of its own (no border, square
     *  corners), so it sits flush in a panel; a page that wants one adds it here. */
    class?: string;
  } = $props();

  /** A marker's width on screen, and the room each takes in a row of them. */
  const PIN = 24;
  const PIN_PITCH = PIN + 3;
  const PINS_A_ROW = 4;
  const LABEL_HEIGHT = 13;
  const ROOM_LABEL_HEIGHT = 11;
  /** Rooms read from about this many pixels a meter up; below it a building is its outline. */
  const PLAN_SCALE = 1.2;
  /** Following a selection never zooms closer than this: a walk, and a marker's room. */
  const FOLLOW_ROUTE_SCALE = 4;
  const FOLLOW_PIN_SCALE = 3;
  /** Rooms are drawn a kind at a time in this order, so the ones that matter end up on top. */
  const KINDS: readonly RoomKind[] = ["closed", "corridor", "restroom", "stairs", "elevator", "room"];
  /** Routes are drawn in this order, so the ones that matter most end up on top. */
  const TONE_ORDER = { quiet: 0, ok: 1, tight: 2, late: 3 } as const;
  const hintId = $props.id();

  let root = $state<HTMLDivElement | null>();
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

  function trace(points: readonly Point[], close = false, digits = 1): string {
    let d = "";
    for (const [i, [x, y]] of points.entries()) d += `${i === 0 ? "M" : "L"}${x.toFixed(digits)} ${y.toFixed(digits)}`;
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

  /** A marker and the spot it marks: its room when the page knows it, else the middle of its building. */
  interface Anchor {
    pin: MapPin;
    building: Building;
    at: Point;
  }

  /** Buildings off the paths' area (a campus elsewhere) are left to the list beside the map. */
  const anchors = $derived.by(() => {
    const out: Anchor[] = [];
    for (const pin of pins) {
      const building = findBuilding(campus, pin.building);
      if (building === undefined || !contains(campus.bounds, building.at)) continue;
      out.push({ pin, building, at: pin.room?.at ?? building.at });
    }
    return out;
  });

  /** The markers by building. */
  const groups = $derived.by(() => {
    const byBuilding = new Map<Building, MapPin[]>();
    for (const { pin, building } of anchors) byBuilding.set(building, [...(byBuilding.get(building) ?? []), pin]);
    return byBuilding;
  });

  /** A building with markers takes the color of its first one that has a color. */
  function tint(building: Building): string | undefined {
    const list = groups.get(building);
    if (list === undefined) return undefined;
    const color = list.find((pin) => pin.color !== null)?.color;
    return color === undefined || color === null ? undefined : `--course: var(--c${colorIndex(color)})`;
  }

  // --- Floor plans --------------------------------------------------------------------------------------------------

  /** A plan ready to draw: its rooms as one path a kind, each room's own path by name, and the named rooms by size. */
  interface Sheet {
    plan: FloorPlan;
    kinds: Record<RoomKind, string>;
    byName: Map<string, string>;
    named: { name: string; at: Point; width: number; height: number }[];
  }

  /** Built once for each set of plans: the strings are long. One plan a building, the first given. */
  const sheets = $derived.by(() => {
    const out = new Map<Building, Sheet>();
    for (const plan of plans) {
      const building = findBuilding(campus, plan.building);
      if (building === undefined || out.has(building)) continue;
      const kinds: Record<RoomKind, string> = { room: "", corridor: "", stairs: "", elevator: "", restroom: "", closed: "" };
      const byName = new Map<string, string>();
      const named: Sheet["named"] = [];
      for (const room of plan.rooms) {
        const d = room.outlines.map((ring) => trace(ring, true, 2)).join("");
        kinds[room.kind] += d;
        if (room.name === "") continue;
        const key = room.name.toUpperCase();
        if (!byName.has(key)) byName.set(key, d);
        const box = room.kind === "room" ? boxAround(room.outlines.flat()) : null;
        if (box !== null) named.push({ name: room.name, at: room.at, width: box[2] - box[0], height: box[3] - box[1] });
      }
      named.sort((a, b) => b.width * b.height - a.width * a.height);
      out.set(building, { plan, kinds, byName, named });
    }
    return out;
  });

  const NO_SHEETS = new Map<Building, Sheet>();
  /** Is the map zoomed in far enough for rooms to read? (Its own value, so a zoom that doesn't cross it changes nothing.) */
  const detailed = $derived(scale >= PLAN_SCALE);
  /** The plans on show: none until the map is zoomed in that far. */
  const drawn = $derived(detailed ? sheets : NO_SHEETS);

  /** The level a marker's room is on when its building is showing another floor; else null. */
  function elsewhere(pin: MapPin, building: Building): string | null {
    const sheet = drawn.get(building);
    if (sheet === undefined || pin.room === undefined || pin.room.floor === sheet.plan.floor) return null;
    return levelOf(pin.room.floor);
  }

  /** The rooms markers are in, on the floors on show, each in its marker's color. */
  const tinted = $derived.by(() => {
    const out = new Map<string, { d: string; color: number | null }>();
    for (const { pin, building } of anchors) {
      const sheet = drawn.get(building);
      if (sheet === undefined || pin.room === undefined || pin.room.floor !== sheet.plan.floor) continue;
      const d = sheet.byName.get(pin.room.name.toUpperCase());
      const key = `${pin.room.floor}/${pin.room.name}`;
      if (d !== undefined && !out.has(key)) out.set(key, { d, color: pin.color });
    }
    return [...out].map(([key, room]) => ({ key, ...room }));
  });

  // --- Markers and labels -------------------------------------------------------------------------------------------

  /** The rows a block of markers makes. */
  function rowsOf(count: number): number {
    return Math.ceil(count / PINS_A_ROW);
  }

  /**
   * Markers that would sit on each other at this scale, as blocks: side by side around the middle of their spots,
   * in rows of four. Markers in different rooms come apart as the map zooms in.
   */
  const blocks = $derived(
    clusterNear(
      anchors.map((anchor) => ({ item: anchor, x: anchor.at[0] * scale, y: anchor.at[1] * scale })),
      PIN_PITCH,
      PINS_A_ROW,
    ).map((cluster) => ({
      ...cluster,
      width: Math.min(cluster.members.length, PINS_A_ROW) * PIN_PITCH,
      height: rowsOf(cluster.members.length) * PIN_PITCH,
    })),
  );

  /** Markers, where they go at this scale (before the map's shift). */
  const markers = $derived.by(() => {
    const out: { pin: MapPin; building: Building; x: number; y: number; away: string | null }[] = [];
    const order = new Map(pins.map((pin, i) => [pin, i]));
    for (const block of blocks) {
      const rows = rowsOf(block.members.length);
      for (const [i, { pin, building }] of block.members.entries()) {
        const row = Math.floor(i / PINS_A_ROW);
        const inRow = Math.min(PINS_A_ROW, block.members.length - row * PINS_A_ROW);
        out.push({
          pin,
          building,
          x: block.x + ((i % PINS_A_ROW) - (inRow - 1) / 2) * PIN_PITCH,
          y: block.y + (row - (rows - 1) / 2) * PIN_PITCH,
          away: elsewhere(pin, building),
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
   * The building codes to show at this scale. A building with markers or with its floor on show always has its code
   * (and the floor's level, "GHC 4"), moved under a block of markers that would cover it. Any other building gets its
   * code once it is about as big on screen as the code, and only where it clears the labels and markers already
   * there, so zooming in brings more of them out.
   */
  const labels = $derived.by(() => {
    const candidates: (LabelBox & { building: Building; text: string; always: boolean })[] = [];
    for (const building of byImportance) {
      const sheet = drawn.get(building);
      const text = sheet === undefined ? building.code : `${building.code} ${sheet.plan.level}`;
      const labelWidth = text.length * 7.2 + 4;
      let x = building.at[0] * scale;
      let y = building.at[1] * scale;
      if (groups.has(building) || sheet !== undefined) {
        const covered = blocks.find((block) => overlaps(block, { x, y, width: labelWidth, height: LABEL_HEIGHT }, 1));
        if (covered !== undefined) {
          x = covered.x;
          y = covered.y + covered.height / 2 + LABEL_HEIGHT / 2 + 1;
        }
        candidates.push({ building, text, always: true, x, y, width: labelWidth, height: LABEL_HEIGHT });
        continue;
      }
      const across = (building.box[2] - building.box[0]) * scale;
      const down = (building.box[3] - building.box[1]) * scale;
      if (across < labelWidth || down < LABEL_HEIGHT) continue;
      candidates.push({ building, text, always: false, x, y, width: labelWidth, height: LABEL_HEIGHT });
    }
    return placeLabels(candidates, blocks);
  });

  /**
   * Room names on the floors on show. A room a marker is in always has its name, over the marker; any other room
   * gets it once the name fits inside the room, biggest rooms first, clear of the markers and the building codes.
   */
  const roomNames = $derived.by(() => {
    if (drawn.size === 0) return [];
    const candidates: (LabelBox & { key: string; text: string; always: boolean })[] = [];
    const marked = new Set<string>();
    for (const block of blocks) {
      const [first] = block.members;
      const room = first?.pin.room;
      if (first === undefined || room === undefined || drawn.get(first.building)?.plan.floor !== room.floor) continue;
      // A block of markers from several rooms (they only meet when far apart rooms are close on screen) names none.
      if (block.members.some((m) => m.pin.room?.floor !== room.floor || m.pin.room.name !== room.name)) continue;
      marked.add(`${room.floor}/${room.name.toUpperCase()}`);
      candidates.push({
        key: `marked/${room.floor}/${room.name}`,
        text: room.name,
        always: true,
        x: block.x,
        y: block.y - block.height / 2 - ROOM_LABEL_HEIGHT / 2 - 1,
        width: room.name.length * 6 + 4,
        height: ROOM_LABEL_HEIGHT,
      });
    }
    for (const sheet of drawn.values()) {
      for (const [i, room] of sheet.named.entries()) {
        const labelWidth = room.name.length * 5.8 + 6;
        if (room.width * scale < labelWidth || room.height * scale < ROOM_LABEL_HEIGHT + 2) continue;
        if (marked.has(`${sheet.plan.floor}/${room.name.toUpperCase()}`)) continue;
        candidates.push({
          key: `${sheet.plan.floor}/${i}`,
          text: room.name,
          always: false,
          x: room.at[0] * scale,
          y: room.at[1] * scale,
          width: labelWidth,
          height: ROOM_LABEL_HEIGHT,
        });
      }
    }
    return placeLabels(candidates, [...blocks, ...labels], 1);
  });

  /** Is the emphasized thing a route or a marker of this map (not something the map isn't showing)? */
  const emphasis = $derived(
    selected !== null && (routes.some((r) => r.id === selected) || pins.some((p) => p.id === selected))
      ? selected
      : null,
  );

  /** Is this floor ("WEH-6") one that its building, showing a plan, isn't showing? */
  function offView(floor: string): boolean {
    const building = findBuilding(campus, buildingOf(floor));
    const sheet = building === undefined ? undefined : drawn.get(building);
    return sheet !== undefined && sheet.plan.floor !== floor;
  }

  /**
   * Each route as the runs it is drawn in. A route through buildings is cut where its floor changes, and a run on a
   * floor its building isn't showing is drawn faint; any other route is one run.
   */
  const lines = $derived(
    routes
      .map((route) => {
        const { points, levels } = route;
        const runs =
          levels === undefined || levels.length !== points.length
            ? [{ d: trace(points), off: false }]
            : runsOf(levels).map((run) => ({
                d: trace(points.slice(run.from, run.to + 1)),
                off: run.level !== null && offView(run.level),
              }));
        return { route, runs };
      })
      .toSorted(
        (a, b) =>
          Number(a.route.id === emphasis) - Number(b.route.id === emphasis) ||
          TONE_ORDER[a.route.tone] - TONE_ORDER[b.route.tone],
      ),
  );

  /** Where routes go up or down inside a building, marked while rooms are on show. */
  const changes = $derived.by(() => {
    if (!detailed) return [];
    return routes.flatMap((route) =>
      route.levels === undefined || route.levels.length !== route.points.length
        ? []
        : floorChanges(route.points, route.levels).map((change, i) => ({
            ...change,
            key: `${route.id}/${i}`,
            route,
            title: `Changes floor: ${change.building} ${change.from} to ${change.to}`,
          })),
    );
  });

  /** The building whose floors are being chosen among, when it has any. */
  const chosen = $derived.by(() => {
    const building = picked === null ? undefined : findBuilding(campus, picked);
    return building !== undefined && building.floors.length > 0 ? building : null;
  });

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

  /** The view that shows a marker's room (or its building) or the whole of a route, closer than the usual fit. */
  function closeUp(id: string): View | null {
    const padding = width < 480 ? 36 : 56;
    const route = routes.find((r) => r.id === id);
    if (route !== undefined) {
      const box = boxAround(route.points.filter((point) => contains(campus.bounds, point, 100)));
      return box === null ? null : fitBox(box, size(), { padding, minSpan: 0, maxScale: FOLLOW_ROUTE_SCALE });
    }
    const anchor = anchors.find((a) => a.pin.id === id);
    if (anchor === undefined) return null;
    if (anchor.pin.room !== undefined) return centeredOn(anchor.at, FOLLOW_PIN_SCALE, size());
    return fitBox(anchor.building.box, size(), { padding, minSpan: 0, maxScale: FOLLOW_PIN_SCALE });
  }

  // With `follow`, the view goes to whatever becomes selected. A selection cleared leaves the view where it is, and
  // from then on the map is the student's to move (fitKey or the fit button shows everything again).
  let followed: string | null = null;
  $effect(() => {
    const id = emphasis;
    const on = follow;
    if (width === 0 || height === 0) return;
    untrack(() => {
      if (id === followed) return;
      followed = id;
      if (!on || id === null) return;
      const to = closeUp(id);
      if (to === null) return;
      untouched = false;
      flyTo(keepInside(to, size(), campus.bounds));
    });
  });

  $effect(() => () => cancelAnimationFrame(frame));

  // --- Marker details -----------------------------------------------------------------------------------------------

  /** How long the mouse rests on a marker before its details show, and how soon after others they show at once. */
  const TIP_DELAY = 120;
  const TIP_WARM = 300;
  /** The marker whose details are on show, and its button. Held: shown by a tap, which has no hover to end it. */
  let tipped = $state.raw<{ id: string; anchor: HTMLElement; held: boolean } | null>(null);
  let tipPanel = $state<HTMLDivElement | null>();
  let tipTimer: ReturnType<typeof setTimeout> | undefined;
  /** The marker the mouse is resting on, until its details show. */
  let tipWaiting: string | null = null;
  let tipHiddenAt = 0;
  /** What the map was last pressed with: "mouse", "touch", "pen", or "" for the keyboard. */
  let pressedWith = "";

  function showTip(id: string, anchor: HTMLElement, wait = 0, held = false): void {
    clearTimeout(tipTimer);
    tipWaiting = null;
    if (wait === 0 || tipped !== null || performance.now() - tipHiddenAt < TIP_WARM) {
      tipped = { id, anchor, held };
      return;
    }
    tipWaiting = id;
    tipTimer = setTimeout(() => {
      tipWaiting = null;
      tipped = { id, anchor, held };
    }, wait);
  }

  /** Puts the details away: one marker's, leaving any other's alone, or whichever are showing. */
  function hideTip(id: string | null = null): void {
    if (id === null || tipWaiting === id) {
      clearTimeout(tipTimer);
      tipWaiting = null;
    }
    if (tipped === null || (id !== null && tipped.id !== id)) return;
    tipped = null;
    tipHiddenAt = performance.now();
  }

  /** The marker with its details on show, as it is drawn now. */
  const tip = $derived.by(() => {
    const id = tipped?.id;
    if (id === undefined) return null;
    return markers.find((m) => m.pin.id === id && m.pin.detail !== undefined) ?? null;
  });
  const tipOpen = $derived(tip !== null);

  /** Sets the panel over its marker, or out of sight when the marker is: off the map's edge, or under something. */
  function placeTip(): void {
    const panel = tipPanel;
    const el = root;
    if (tipped === null || panel === undefined || panel === null || el === undefined || el === null) return;
    const box = tipped.anchor.getBoundingClientRect();
    const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const seen = tipped.anchor.isConnected && over !== null && el.contains(over);
    panel.style.visibility = seen ? "" : "hidden";
    if (!seen) return;
    place(tipped.anchor, panel, { placement: "top", offset: 8 });
    // Over the map where it fits, not out past the map's side.
    const map = el.getBoundingClientRect();
    const size = panel.getBoundingClientRect();
    if (size.width + 16 > map.width) return;
    const left = Math.min(Math.max(size.left, map.left + 8), map.right - 8 - size.width);
    panel.style.left = `${Math.round(left)}px`;
  }

  $effect(() => {
    const panel = tipPanel;
    if (!tipOpen || panel === undefined || panel === null) return;
    showPanel(panel);
    const outside = (event: Event): void => {
      if (event.target instanceof Node && root?.contains(event.target) !== true) hideTip();
    };
    const onkey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") hideTip();
    };
    window.addEventListener("scroll", placeTip, { capture: true, passive: true });
    window.addEventListener("resize", placeTip, { passive: true });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", onkey);
    return () => {
      window.removeEventListener("scroll", placeTip, { capture: true });
      window.removeEventListener("resize", placeTip);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", onkey);
      hidePanel(panel);
    };
  });

  /** The keyboard has reached a marker the map was moved away from: the map slides over to it. */
  function reveal(marker: HTMLElement): void {
    const box = root?.getBoundingClientRect();
    if (box === undefined) return;
    const at = marker.getBoundingClientRect();
    const pad = Math.min(48, box.width / 4, box.height / 4);
    const short = (low: number, high: number, from: number, to: number): number =>
      low < from + pad ? from + pad - low : high > to - pad ? to - pad - high : 0;
    const dx = short(at.left, at.right, box.left, box.right);
    const dy = short(at.top, at.bottom, box.top, box.bottom);
    if (dx === 0 && dy === 0) return;
    untouched = false;
    flyTo(keepInside(panBy(view, dx, dy), size(), campus.bounds));
    // The browser may have scrolled the page toward where the marker was, out of sight: back to the map.
    requestAnimationFrame(() => root?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  }

  // The panel keeps to its marker as the map moves under it and as the marker's place in its block changes.
  $effect(() => {
    void view;
    void tip;
    if (tipOpen) placeTip();
  });

  // Details shown by a tap go when something else is picked, and any go with the markers they were among.
  $effect(() => {
    const id = selected;
    untrack(() => {
      if (tipped?.held === true && tipped.id !== id) hideTip();
    });
  });
  $effect(() => {
    void fitKey;
    untrack(() => hideTip());
  });

  $effect(() => () => clearTimeout(tipTimer));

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
    pressedWith = event.pointerType;
    // A press anywhere but on the marker whose details are showing puts them away.
    if (tipped !== null && event.target !== tipped.anchor) hideTip();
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
      hideTip();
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
    pressedWith = "";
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

  // The floor on show is kept in sight in the switcher, which scrolls when a building has more floors than fit.
  // (When the switcher goes away the binding leaves null here, not undefined: test for either.)
  let floorList = $state<HTMLDivElement | null>();
  $effect(() => {
    const list = floorList;
    void (chosen === null ? null : sheets.get(chosen)?.plan.level);
    void width;
    if (list === undefined || list === null) return;
    const pressed = list.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (pressed === null) return;
    const box = list.getBoundingClientRect();
    const at = pressed.getBoundingClientRect();
    list.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
    list.scrollTop += at.top - box.top - (box.height - at.height) / 2;
  });

  /** A click on a building with floors opens its floor switcher; on any other building it is a click on the map. */
  function pick(event: MouseEvent, building: Building): void {
    if (onbuilding === undefined || building.floors.length === 0) return;
    event.stopPropagation();
    onbuilding(building.code);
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
    if (el === undefined || el === null) return;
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

<!-- The map takes focus so the keyboard can move it; its markers and routes are buttons of their own. Its box clips
     without being a scroller (overflow: clip): a browser bringing a focused marker into view would scroll a hidden
     one, and leave the map blank. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={root}
  bind:clientWidth={width}
  bind:clientHeight={height}
  role="group"
  aria-label={label}
  aria-describedby={hintId}
  tabindex="0"
  class="campus-map relative touch-none overflow-clip select-none focus-visible:-outline-offset-2 {dragging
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
    {#if onbuilding}A building with floors opens its list of floors.{/if}
  </p>

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <svg
    class="block size-full {ready ? '' : 'invisible'}"
    style={widths}
    onclick={() => {
      hideTip();
      onselect?.(null);
    }}
    ondblclick={(event) => zoom(event.shiftKey ? 1 / 1.8 : 1.8, local(event), true)}
  >
    <g transform={world} aria-hidden="true">
      <path d={ground.streets} class="way street" />
      <path d={ground.service} class="way service" />
      <path d={ground.paths} class="way path" />
      {#each shapes as shape (shape.building.code)}
        {@const planned = drawn.has(shape.building)}
        <path
          d={shape.d}
          class="building {planned ? 'planned' : groups.has(shape.building) ? 'marked' : ''} {onbuilding !== undefined &&
          shape.building.floors.length > 0
            ? 'pickable'
            : ''} {shape.building === chosen ? 'picked' : ''}"
          style={planned ? undefined : tint(shape.building)}
          onclick={(event) => pick(event, shape.building)}
        >
          <title>{shape.building.name} ({shape.building.code})</title>
        </path>
      {/each}
      <!-- Floors on show: clicks go through them to their building. -->
      <g class="pointer-events-none">
        {#each drawn as [building, sheet] (building.code)}
          <g class="plan">
            {#each KINDS as kind (kind)}
              {#if sheet.kinds[kind] !== ""}<path d={sheet.kinds[kind]} class="room room-{kind}" />{/if}
            {/each}
          </g>
        {/each}
        {#each tinted as room (room.key)}
          <path
            d={room.d}
            class="room room-marked"
            style={room.color === null ? undefined : `--course: var(--c${colorIndex(room.color)})`}
          />
        {/each}
        {#each shapes as shape (shape.building.code)}
          {#if drawn.has(shape.building)}<path d={shape.d} class="edge {shape.building === chosen ? 'picked' : ''}" />{/if}
        {/each}
      </g>
    </g>

    <g transform={shift} aria-hidden="true" class="pointer-events-none">
      {#each roomNames as item (item.key)}
        {#if !item.always}<text x={item.x} y={item.y} class="room-name">{item.text}</text>{/if}
      {/each}
      {#each labels as item (item.building.code)}
        {#if !item.always}<text x={item.x} y={item.y} class="label">{item.text}</text>{/if}
      {/each}
    </g>

    <g transform={world} aria-hidden="true">
      {#each lines as { route, runs } (route.id)}
        <g class="route tone-{route.tone} {route.id === emphasis ? 'chosen' : emphasis === null ? '' : 'receded'}">
          {#each runs as run, i (i)}
            {#if !run.off}<path d={run.d} class="halo" />{/if}
          {/each}
          {#each runs as run, i (i)}
            <path d={run.d} class="line {run.off ? 'off' : ''}" />
          {/each}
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

    <!-- Where a route goes up or down a floor: a ring on the line, named for what it is. -->
    <g transform={shift}>
      {#each changes as change (change.key)}
        <circle
          cx={change.at[0] * scale}
          cy={change.at[1] * scale}
          r="4.5"
          role="img"
          aria-label={change.title}
          class="change tone-{change.route.tone} {emphasis !== null && change.route.id !== emphasis ? 'receded' : ''}"
        >
          <title>{change.title}</title>
        </circle>
      {/each}
    </g>

    <!-- The codes of buildings with markers or a floor on show go over the routes, which start under them. -->
    <g transform={shift} aria-hidden="true" class="pointer-events-none">
      {#each roomNames as item (item.key)}
        {#if item.always}<text x={item.x} y={item.y} class="room-name marked">{item.text}</text>{/if}
      {/each}
      {#each labels as item (item.building.code)}
        {#if item.always}<text x={item.x} y={item.y} class="label marked">{item.text}</text>{/if}
      {/each}
    </g>
  </svg>

  <div
    class="pointer-events-none absolute top-0 left-0 {ready ? '' : 'invisible'}"
    style="transform: translate({(-view.x * view.scale).toFixed(2)}px, {(-view.y * view.scale).toFixed(2)}px)"
  >
    {#each markers as { pin, x, y, away } (pin.id)}
      {@const title = away === null ? pin.title : `${pin.title}, on floor ${away}`}
      <button
        type="button"
        class="pin {away === null ? '' : 'elsewhere'} {pin.id === emphasis
          ? 'chosen'
          : emphasis !== null && pins.some((p) => p.id === emphasis)
            ? 'receded'
            : ''}"
        style="left: {x.toFixed(1)}px; top: {y.toFixed(1)}px; {pin.color === null
          ? ''
          : `--course: var(--c${colorIndex(pin.color)})`}"
        aria-label={title}
        aria-pressed={pin.id === emphasis}
        onpointerenter={(event) => {
          if (event.pointerType !== "touch" && !dragging) showTip(pin.id, event.currentTarget, TIP_DELAY);
        }}
        onpointerleave={(event) => {
          if (event.pointerType !== "touch") hideTip(pin.id);
        }}
        onfocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible")) return;
          reveal(event.currentTarget);
          showTip(pin.id, event.currentTarget);
        }}
        onblur={() => hideTip(pin.id)}
        onclick={(event) => {
          // A tap has no hover, so it shows the details itself; a click has seen them and is on to the list.
          if (pressedWith === "touch") showTip(pin.id, event.currentTarget, 0, true);
          else if (pressedWith !== "") hideTip();
          onselect?.(pin.id);
        }}
      >
        {pin.label}
      </button>
    {/each}
    <!-- For the keyboard, which can't click a building: a button under the code of each building that has markers or
         a floor on show, seen only while it has the focus. -->
    {#if onbuilding}
      {#each labels as item (item.building.code)}
        {#if item.always && item.building.floors.length > 0}
          <button
            type="button"
            class="floors-key"
            style="left: {item.x.toFixed(1)}px; top: {(item.y + LABEL_HEIGHT / 2 + 2).toFixed(1)}px"
            aria-expanded={item.building === chosen}
            onclick={() => onbuilding(item.building.code)}
          >
            Floors of {item.building.code}
          </button>
        {/if}
      {/each}
    {/if}
  </div>

  {#if chosen}
    {@const showing = sheets.get(chosen)?.plan.level ?? null}
    {@const narrow = width < 480}
    <!-- A column in a corner of a wide map, top floor first as the building stands; a strip along the top of a narrow
         one (a phone), lowest floor first, so it doesn't cover the side of the map. -->
    <div
      data-map-control
      role="group"
      aria-label="Floors of {chosen.name}"
      class="absolute top-2 left-2 flex cursor-default rounded-field border border-line bg-surface shadow-popover {narrow
        ? 'max-w-[calc(100%-4.25rem)] items-center'
        : 'max-h-[calc(100%-2.25rem)] flex-col'}"
    >
      <div
        class="flex shrink-0 items-center gap-1 border-line {narrow
          ? 'order-last border-l p-0.5'
          : 'border-b py-0.5 pr-0.5 pl-2.5'}"
      >
        {#if !narrow}
          <span class="flex-1 text-label-md font-semibold text-strong" title={chosen.name}>{chosen.code}</span>
        {/if}
        <IconButton
          label="Close the floor list"
          icon={X}
          size="sm"
          class="max-md:size-9"
          onclick={() => onbuilding?.(null)}
        />
      </div>
      {#if narrow}
        <span class="shrink-0 pr-1 pl-2.5 text-label-md font-semibold text-strong" title={chosen.name}
          >{chosen.code}</span
        >
      {/if}
      <div
        bind:this={floorList}
        class="flex min-h-0 min-w-0 gap-0.5 p-1 {narrow ? 'overflow-x-auto' : 'flex-col overflow-y-auto'}"
      >
        {#each narrow ? chosen.floors : chosen.floors.toReversed() as level (level)}
          <button
            type="button"
            class="floor"
            aria-pressed={level === showing}
            aria-label="Floor {level}"
            onclick={() => onfloor?.(chosen.code, level)}
          >
            {level}
          </button>
        {/each}
      </div>
    </div>
  {/if}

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

  <!-- A marker's details. They say what the marker's own name does, so they are kept from being read out twice. -->
  <div
    bind:this={tipPanel}
    popover="manual"
    data-floating
    aria-hidden="true"
    class="pointer-events-none max-w-72 {panelSurface} px-3 py-2.5 text-left"
  >
    {#if tip?.pin.detail}
      {@const detail = tip.pin.detail}
      <p class="flex items-center gap-2 text-label-lg text-strong">
        <span
          class="tip-number"
          style={tip.pin.color === null ? undefined : `--course: var(--c${colorIndex(tip.pin.color)})`}
          >{tip.pin.label}</span
        >{detail.heading}
      </p>
      {#if detail.name}<p class="mt-1 text-body-2 text-ink">{detail.name}</p>{/if}
      <p class="tabular {detail.name ? '' : 'mt-1'} text-body-2 text-ink">{detail.when}</p>
      <p class="mt-1 text-label-md font-normal text-muted">
        <span class="text-ink">{detail.room}</span>{#if detail.place}&nbsp;&middot; {detail.place}{/if}
      </p>
      {#if tip.away !== null}
        <p class="text-label-md font-normal text-muted">The map is showing another floor of {tip.building.code}.</p>
      {/if}
    {/if}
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
    /* A floor on show: halls are the lightest thing on it, rooms a step toward the building's own color, and what
       nobody walks into (shafts, plant rooms) the building's color itself. */
    --hall: var(--color-surface);
    --cell: color-mix(in oklab, var(--color-line-strong) 26%, var(--color-surface));
    --wall: color-mix(in oklab, var(--color-line-strong) 80%, var(--color-surface));
    --climb: color-mix(in oklab, var(--color-accent) 24%, var(--color-surface));
    background: var(--ground);
  }

  :global(.dark) .campus-map {
    --street: var(--color-line);
    --lane: color-mix(in oklab, var(--color-line-strong) 55%, var(--ground));
    --hall: color-mix(in oklab, var(--color-line-strong) 62%, var(--color-surface));
    --cell: color-mix(in oklab, var(--color-line-strong) 24%, var(--color-surface));
    --wall: color-mix(in oklab, var(--color-line-strong) 90%, var(--color-surface));
    --climb: color-mix(in oklab, var(--color-accent) 34%, var(--color-surface));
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

  .building.pickable {
    cursor: pointer;
  }

  .campus-map:global(.cursor-grabbing) .building.pickable {
    cursor: grabbing;
  }

  .building.picked {
    stroke: var(--color-strong);
    stroke-width: 2px;
  }

  /* Under a floor on show, the building is the floor's own ground: whatever the plan leaves out is wall or shaft. */
  .building.planned {
    fill: var(--block);
    stroke: none;
  }

  .room {
    fill: var(--cell);
    fill-rule: evenodd;
    stroke: var(--wall);
    stroke-width: 0.6px;
    stroke-linejoin: round;
  }

  .room-corridor {
    fill: var(--hall);
    stroke: none;
  }

  .room-closed {
    fill: var(--block);
    stroke: none;
  }

  .room-stairs,
  .room-elevator {
    fill: var(--climb);
    stroke: color-mix(in oklab, var(--color-accent) 55%, var(--wall));
  }

  .room-marked {
    fill: color-mix(in oklab, var(--course, var(--color-muted)) 46%, var(--color-surface));
    stroke: var(--course, var(--color-ink));
    stroke-width: 1.75px;
  }

  /* The building's edge again, over its rooms. (Not called "outline": that is a utility class of the app's.) */
  .edge {
    fill: none;
    stroke: var(--block-edge);
    stroke-width: 1.25px;
    stroke-linejoin: round;
  }

  .edge.picked {
    stroke: var(--color-strong);
    stroke-width: 2px;
  }

  .room-name {
    fill: var(--color-ink);
    font-size: 9.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    text-anchor: middle;
    dominant-baseline: central;
  }

  .room-name.marked {
    fill: var(--color-strong);
    font-weight: 700;
    paint-order: stroke;
    stroke: var(--color-surface);
    stroke-width: 3px;
    stroke-linejoin: round;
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

  /* A stretch on a floor its building isn't showing: there, but not on this floor. */
  .line.off {
    stroke-width: 2.5px;
    stroke-dasharray: 2 6;
    opacity: 0.55;
  }

  .change {
    fill: var(--color-surface);
    stroke: var(--tone);
    stroke-width: 2.5px;
  }

  .change.receded {
    opacity: 0.35;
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

  /* On a floor its building isn't showing: hollow, so it reads as not here. */
  .pin.elsewhere {
    border: 1.5px dashed color-mix(in oklab, var(--course, var(--color-muted)) 84%, var(--color-strong));
    background: color-mix(in oklab, var(--color-surface) 82%, transparent);
    color: color-mix(in oklab, var(--course, var(--color-muted)) 70%, var(--color-strong));
  }

  /* The marker again, at the head of its details. */
  .tip-number {
    display: grid;
    flex: none;
    min-width: 20px;
    height: 20px;
    padding: 0 4px;
    place-items: center;
    border-radius: 9999px;
    background: color-mix(in oklab, var(--course, var(--color-muted)) 84%, var(--color-strong));
    color: var(--color-surface);
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .floors-key {
    position: absolute;
    padding: 2px 8px;
    border: 1px solid var(--color-line-strong);
    border-radius: 9999px;
    background: var(--color-surface);
    color: var(--color-strong);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    transform: translateX(-50%);
    opacity: 0;
    pointer-events: none;
  }

  .floors-key:focus-visible {
    z-index: 2;
    opacity: 1;
    pointer-events: auto;
  }

  .floor {
    display: grid;
    flex: none;
    min-width: 2.25rem;
    height: 1.75rem;
    place-items: center;
    padding: 0 0.5rem;
    border-radius: 6px;
    color: var(--color-ink);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .floor:hover {
    background: var(--color-hover);
  }

  .floor[aria-pressed="true"] {
    background: var(--color-accent);
    color: var(--color-on-accent);
  }

  @media (pointer: coarse) {
    .floor {
      min-width: 2rem;
      height: 2rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pin {
      transition: none;
    }
  }
</style>
