// What the campus map dialog and the schedule page's walk summary say and draw for a day's stops and legs
// (core/campus/commute.ts): the wording of each leg, the map's markers and routes, and a rush in one line.
import {
  formatMeters,
  formatMinutes,
  type DayPlan,
  type Leg,
  type Stop,
  type WalkIssue,
} from "../../core/campus/commute.ts";
import { DAY_SHORT, formatTime, formatTimeRange } from "../../core/time.ts";
import type { MapPin, MapRoute } from "./map-types.ts";

export function legId(leg: Leg): string {
  return `${leg.from.key}>${leg.to.key}`;
}

export interface LegText {
  /** How long the move takes: "About 6 min walk (380 m)". */
  main: string;
  /** How that sits in the time there is: "10 min gap between classes: 2 min to spare". */
  note: string;
  /** ok: plain. tight, late: a warning. quiet: not a walk made straight from one class to the next. */
  tone: MapRoute["tone"];
  /** For a route through buildings, the way it goes: "Indoors all the way, through NSH". */
  route: string | null;
}

function codes(stops: readonly Stop[]): string {
  const list = [...new Set(stops.map((s) => s.code))];
  return list.length < 3
    ? list.join(" and ")
    : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/** The time there is for a leg, in words: "10 min gap between classes". */
function timeBetween(leg: Leg, things: string): string {
  if (leg.remote.length === 0) return `${formatMinutes(leg.gap)} gap between ${things}`;
  return `${formatMinutes(leg.window)} clear around ${codes(leg.remote)} (remote)`;
}

/** `things` is what the stops are, for the wording of the gap: "classes" or "exams". */
export function legText(leg: Leg, things = "classes"): LegText {
  const tone = leg.level === "ok" ? (leg.direct ? "ok" : "quiet") : leg.level;
  if (leg.kind === "same-room") {
    return { main: "Same room", note: timeBetween(leg, things), tone, route: null };
  }
  const rough = leg.walk?.rough === true;
  const main =
    leg.kind === "inside"
      ? `About ${formatMinutes(leg.minutes)}, same building`
      : `About ${formatMinutes(leg.minutes)} walk${leg.walk === null || rough ? "" : ` (${formatMeters(leg.walk.meters)})`}`;
  const spare = leg.window * 60 - leg.seconds;
  let note = timeBetween(leg, things);
  if (leg.level === "late") note += `: about ${formatMinutes(Math.ceil(-spare / 60))} late`;
  else if (leg.level === "tight" && spare < 0) note += ": only in a hurry";
  else if (leg.level === "tight") {
    const minutes = Math.floor(spare / 60);
    note += minutes === 0 ? ": no time to spare" : `: ${formatMinutes(minutes)} to spare`;
  }
  if (rough && leg.to.place.kind === "building" && leg.from.place.kind === "building") {
    note += ". A rough guess: one of them is off the main campus";
  }
  return { main, note, tone, route: routeText(leg) };
}

/** Which buildings a route through buildings passes, and whether it ever goes outdoors. */
function routeText(leg: Leg): string | null {
  const { walk } = leg;
  if (walk === null || walk.levels === undefined || leg.kind !== "walk") return null;
  const via = walk.via ?? [];
  const through = via.length === 0 ? "" : `through ${listOf(via)}`;
  if (walk.indoors === true)
    return through === "" ? "Indoors all the way" : `Indoors all the way, ${through}`;
  return through === "" ? null : `${through.slice(0, 1).toUpperCase()}${through.slice(1)}`;
}

function listOf(items: readonly string[]): string {
  return items.length < 3
    ? items.join(" and ")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * What a stop's room is in, in words: "Rashid Auditorium, Gates and Hillman Centers, floor 4, one of 3 rooms". The
 * room's other name and its floor are CMU Maps' (signed in). Empty for a stop that isn't in a building on the map.
 */
export function placeNote(stop: Stop): string {
  if (stop.place.kind !== "building") return "";
  const { spot, building } = stop.place;
  const parts = [
    spot?.aliases[0],
    building.name,
    spot === undefined ? undefined : `floor ${spot.level}`,
    stop.note,
  ];
  return parts.filter((part) => part !== undefined && part !== "").join(", ");
}

/**
 * A numbered marker for each stop that is in a building; the numbers follow the day's order, gaps and all. `days`
 * names the day of a stop by its key, for stops that aren't all on one day (exams): "Monday, December 14".
 */
export function mapPins(
  stops: readonly Stop[],
  days: ReadonlyMap<string, string> = new Map(),
): MapPin[] {
  const pins: MapPin[] = [];
  stops.forEach((stop, index) => {
    if (stop.place.kind !== "building") return;
    const day = days.get(stop.key);
    const on = day === undefined ? "" : `${day}, `;
    pins.push({
      id: stop.key,
      building: stop.place.building.code,
      label: String(index + 1),
      color: stop.color,
      title: `${index + 1}. ${stop.code} ${stop.part}, ${stop.place.label}, ${on}${stop.when ?? formatTime(stop.start)}`,
      detail: {
        heading: `${stop.code} ${stop.part}`,
        name: stop.title === stop.code ? "" : stop.title,
        when: `${on}${stop.when ?? formatTimeRange(stop.start, stop.end)}`,
        room: stop.place.label,
        place: placeNote(stop),
      },
      ...(stop.place.spot === undefined
        ? {}
        : {
            room: {
              at: stop.place.spot.at,
              floor: stop.place.spot.floor,
              name: stop.place.spot.name,
            },
          }),
    });
  });
  return pins;
}

/** The walks between buildings, as lines for the map. */
export function mapRoutes(legs: readonly Leg[]): MapRoute[] {
  const routes: MapRoute[] = [];
  for (const leg of legs) {
    if (leg.walk === null || leg.walk.points.length < 2) continue;
    routes.push({
      id: legId(leg),
      points: leg.walk.points,
      tone: legText(leg).tone,
      title: `${leg.from.place.label} to ${leg.to.place.label}, about ${formatMinutes(leg.minutes)}`,
      ...(leg.walk.levels === undefined ? {} : { levels: leg.walk.levels }),
    });
  }
  return routes;
}

export function dayList(days: readonly number[]): string {
  return days.map((d) => DAY_SHORT[d] ?? "").join(", ");
}

/** A rush in two lines: where, then when and by how much. */
export function issueText(
  issue: WalkIssue,
  miniName: (mini: number) => string,
): { main: string; note: string } {
  const { leg } = issue;
  const move = leg.kind === "walk" ? "walk" : "to change rooms";
  const session = issue.minis === null ? "" : ` (${issue.minis.map(miniName).join(", ")})`;
  const time =
    leg.remote.length === 0
      ? `in a ${formatMinutes(leg.gap)} gap`
      : `with ${formatMinutes(leg.window)} clear around ${codes(leg.remote)} (remote)`;
  return {
    main: `${leg.from.place.label} to ${leg.to.place.label}`,
    note: `${dayList(issue.days)}${session}: about ${formatMinutes(leg.minutes)} ${move} ${time}`,
  };
}

/** The longest walk made straight from one class to the next in a week, or null when there is none. */
export function longestDirect(plans: readonly DayPlan[]): { leg: Leg; days: number[] } | null {
  let best: { leg: Leg; days: number[] } | null = null;
  for (const plan of plans) {
    for (const leg of plan.legs) {
      if (!leg.direct || leg.kind === "same-room") continue;
      if (best !== null && legId(best.leg) === legId(leg)) best.days.push(plan.day);
      else if (best === null || leg.seconds > best.leg.seconds) best = { leg, days: [plan.day] };
    }
  }
  return best;
}

/** "3 classes, about 11 min of walking between them". */
export function daySummary(plan: DayPlan, noun = "class"): string {
  const count = `${plan.stops.length} ${plan.stops.length === 1 ? noun : `${noun}${noun.endsWith("s") ? "es" : "s"}`}`;
  if (plan.walking === 0) return count;
  return `${count}, about ${formatMinutes(plan.walking)} of walking between them`;
}

/**
 * The floor each building's plan should show, as building code to level, from what is on the map. In order of say:
 * the floors the student picked; where the selected walk starts, ends and passes through; the selected stop's
 * room; then every stop's room, first come first.
 */
export function shownFloors(
  stops: readonly Stop[],
  legs: readonly Leg[],
  selected: string | null,
  picked: Readonly<Record<string, string>>,
): Map<string, string> {
  const shown = new Map<string, string>(Object.entries(picked));
  const show = (floor: string | undefined): void => {
    if (floor === undefined) return;
    const dash = floor.indexOf("-");
    const building = floor.slice(0, dash);
    if (dash > 0 && !shown.has(building)) shown.set(building, floor.slice(dash + 1));
  };
  // A stop's floor: its room's in CMU Maps' data, else the one its room number names, if the building has it.
  const spot = (stop: Stop): string | undefined => {
    if (stop.place.kind !== "building") return undefined;
    const { building, floor } = stop.place;
    if (stop.place.spot !== undefined) return stop.place.spot.floor;
    return floor !== null && building.floors.includes(floor)
      ? `${building.code}-${floor}`
      : undefined;
  };

  const leg = legs.find((l) => legId(l) === selected);
  if (leg !== undefined) {
    show(spot(leg.from));
    show(spot(leg.to));
    // A building the walk only passes through shows the floor most of the way through it is on.
    const counts = new Map<string, number>();
    for (const level of leg.walk?.levels ?? []) {
      if (level !== null) counts.set(level, (counts.get(level) ?? 0) + 1);
    }
    for (const [floor] of [...counts].toSorted((a, b) => b[1] - a[1])) show(floor);
  }
  const stop = stops.find((s) => s.key === selected);
  if (stop !== undefined) show(spot(stop));
  for (const each of stops) show(spot(each));
  return shown;
}

/** "9 class meetings in 5 buildings", for the list of every place a schedule's classes meet. */
export function placesSummary(stops: readonly Stop[]): string {
  const buildings = new Set<string>();
  for (const stop of stops) {
    if (stop.place.kind === "building") buildings.add(stop.place.building.code);
  }
  const meetings = `${stops.length} class ${stops.length === 1 ? "meeting" : "meetings"}`;
  if (buildings.size === 0) return meetings;
  return `${meetings} in ${buildings.size} ${buildings.size === 1 ? "building" : "buildings"}`;
}
