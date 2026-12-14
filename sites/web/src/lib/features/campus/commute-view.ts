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
import { DAY_SHORT, formatTime } from "../../core/time.ts";
import type { MapPin, MapRoute } from "./map-types.ts";

export function legId(leg: Leg): string {
  return `${leg.from.key}>${leg.to.key}`;
}

export interface LegText {
  /** How long the move takes: "About 6 min walk (380 m)". */
  main: string;
  /** How that sits in the time there is: "10 min between them: 2 min to spare". */
  note: string;
  /** ok: plain. tight, late: a warning. quiet: not a walk made straight from one class to the next. */
  tone: MapRoute["tone"];
}

function codes(stops: readonly Stop[]): string {
  const list = [...new Set(stops.map((s) => s.code))];
  return list.length < 3
    ? list.join(" and ")
    : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/** The time there is for a leg, in words. */
function timeBetween(leg: Leg): string {
  if (leg.remote.length === 0) return `${formatMinutes(leg.gap)} between them`;
  return `${formatMinutes(leg.window)} clear around ${codes(leg.remote)} (remote)`;
}

export function legText(leg: Leg): LegText {
  const tone = leg.level === "ok" ? (leg.direct ? "ok" : "quiet") : leg.level;
  if (leg.kind === "same-room") {
    return { main: "Same room", note: timeBetween(leg), tone };
  }
  const rough = leg.walk?.rough === true;
  const main =
    leg.kind === "inside"
      ? `About ${formatMinutes(leg.minutes)}, same building`
      : `About ${formatMinutes(leg.minutes)} walk${leg.walk === null || rough ? "" : ` (${formatMeters(leg.walk.meters)})`}`;
  const spare = leg.window * 60 - leg.seconds;
  let note = timeBetween(leg);
  if (leg.level === "late") note += `: about ${formatMinutes(Math.ceil(-spare / 60))} late`;
  else if (leg.level === "tight" && spare < 0) note += ": only in a hurry";
  else if (leg.level === "tight") {
    const minutes = Math.floor(spare / 60);
    note += minutes === 0 ? ": no time to spare" : `: ${formatMinutes(minutes)} to spare`;
  }
  if (rough && leg.to.place.kind === "building" && leg.from.place.kind === "building") {
    note += ". A rough guess: one of them is off the main campus";
  }
  return { main, note, tone };
}

/** A numbered marker for each stop that is in a building; the numbers follow the day's order, gaps and all. */
export function mapPins(stops: readonly Stop[]): MapPin[] {
  const pins: MapPin[] = [];
  stops.forEach((stop, index) => {
    if (stop.place.kind !== "building") return;
    pins.push({
      id: stop.key,
      building: stop.place.building.code,
      label: String(index + 1),
      color: stop.color,
      title: `${index + 1}. ${stop.code} ${stop.part}, ${stop.place.label}, ${formatTime(stop.start)}`,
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
