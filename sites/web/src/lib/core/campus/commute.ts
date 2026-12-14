// Walks between the classes (or exams) of one day: which ones a student makes straight from one room to the next,
// how long each takes, and which are a rush. Times are for a steady walk (WALK_SPEED) along the route walk.ts finds:
// for a signed-in student, CMU Maps' own route from room to room through the buildings; otherwise an estimate along
// outdoor paths with allowances for the stairs and corridors, whose constants were checked against CMU Maps' routes
// for a sample of classrooms (at the same pace the two agree to within about a minute). Neither counts packing up
// or waiting for an elevator, which is why a walk that leaves little to spare is called a rush. Times of day are
// minutes after midnight.
import { sectionLabel } from "../blocks.ts";
import type { ResolvedEntry } from "../state/schedule-view.ts";
import { formatDays, formatTimeRange, isScheduled } from "../time.ts";
import type { Day, Section } from "../types.ts";
import type { Campus } from "./campus.ts";
import {
  examPlace,
  floorsApart,
  floorsFromEntrance,
  resolvePlace,
  type BuildingPlace,
  type Place,
} from "./places.ts";
import { walkBetween, walkIndoors, type Walk } from "./walk.ts";

/** Meters a second: about 3 miles an hour, a steady walk with a bag. */
export const WALK_SPEED = 1.3;
/** Seconds for each floor between a room and its building's entrance level... */
const FLOOR_SECONDS = 20;
/** ...up to this many floors, beyond which an elevator is as quick. */
const MAX_FLOORS = 4;
/** Seconds along the corridors between a room and the way out of its building, which no path data covers. */
const INSIDE_SECONDS = 40;
/** Seconds along the corridors between two rooms of one building. */
const CORRIDOR_SECONDS = 60;
/** A walk that leaves fewer minutes than this to spare (to pack up, to find a seat) is a rush. */
export const TIGHT_MINUTES = 3;
/** Hurrying covers the same ground in about this share of the time: a walk is too long only if that isn't enough. */
const HURRY = 0.8;
/** With no more than this many minutes between two classes, a student goes straight from one to the other. */
export const DIRECT_MINUTES = 30;
/** ...and also when the time between leaves less than this beyond the walk itself. */
const DIRECT_SPARE = 15;

/** One class meeting or exam on one day. */
export interface Stop {
  /** The same for a meeting on each day it meets, so a walk that repeats through the week is one walk. */
  key: string;
  courseId: string;
  code: string;
  title: string;
  /** "Lec 1", "Rec A", "Final exam". */
  part: string;
  /** Index into the course palette. */
  color: number;
  start: number;
  end: number;
  place: Place;
  /** Something to say beside the place: an exam held in several rooms is listed by the first of them. */
  note?: string;
  /** When it meets, in words, for a stop that stands for every day of a meeting: "MWF 9:30-10:50 AM, Mini 3". */
  when?: string;
}

export type LegLevel = "ok" | "tight" | "late";

/** Getting from one stop to the next one that has a known place. */
export interface Leg {
  from: Stop;
  to: Stop;
  /** walk: between buildings. inside: between rooms of one building. same-room: no move at all. */
  kind: "walk" | "inside" | "same-room";
  /** The route: for a walk between buildings, and inside one when the campus has its floors. */
  walk: Walk | null;
  /** The time it takes at a steady walk, room to room. */
  seconds: number;
  /** The same in whole minutes, as shown. */
  minutes: number;
  /** Minutes from the end of one to the start of the other. */
  gap: number;
  /** Minutes free for the move: the gap, or its longest stretch clear of the remote classes in between. */
  window: number;
  /** Remote classes that fall between the two. */
  remote: Stop[];
  /** late: there isn't time for the move even in a hurry. tight: little to spare, or none without hurrying. */
  level: LegLevel;
  /** A student goes straight from one to the other, rather than somewhere else in between. */
  direct: boolean;
}

export interface DayPlan {
  day: Day;
  /** In order of start time. */
  stops: Stop[];
  legs: Leg[];
  /** Minutes of moving on the day's direct legs. */
  walking: number;
}

/** A rush that repeats: the same two meetings on several days, in some sessions or all of them. */
export interface WalkIssue {
  level: "tight" | "late";
  leg: Leg;
  days: Day[];
  /** The minis it happens in, when it doesn't happen all semester. */
  minis: number[] | null;
}

/** "Lec 1", "Rec A" for a recitation or lab under a lecture, "Sec A" for a section that stands alone. */
function partName(section: Section): string {
  return section.parent === null ? sectionLabel(section) : `Rec ${section.name}`;
}

function runsIn(section: Section, mini: number | null): boolean {
  return mini === null || section.mini === null || section.mini === mini;
}

/**
 * How long it takes between two places in buildings, and the route. With the campus's indoor data (signed in) that
 * is the walk from room to room along the corridors and stairs; without it, the outdoor walk between the two
 * buildings with allowances for the stairs and corridors at each end.
 */
export function travel(
  campus: Campus,
  from: BuildingPlace,
  to: BuildingPlace,
): Pick<Leg, "kind" | "walk" | "seconds"> {
  const sameBuilding = from.building.code === to.building.code;
  const sameRoom =
    sameBuilding &&
    from.room !== null &&
    to.room !== null &&
    from.room.toUpperCase() === to.room.toUpperCase();
  if (sameRoom) return { kind: "same-room", walk: null, seconds: 0 };
  const inside = walkIndoors(campus, from, to);
  if (inside !== null) {
    return {
      kind: sameBuilding ? "inside" : "walk",
      walk: inside,
      seconds: inside.meters / WALK_SPEED,
    };
  }
  if (sameBuilding) {
    const floors = Math.min(floorsApart(from, to), MAX_FLOORS);
    return { kind: "inside", walk: null, seconds: CORRIDOR_SECONDS + floors * FLOOR_SECONDS };
  }
  const walk = walkBetween(campus, from.building, to.building);
  const floors =
    Math.min(floorsFromEntrance(from), MAX_FLOORS) + Math.min(floorsFromEntrance(to), MAX_FLOORS);
  return {
    kind: "walk",
    walk,
    seconds: walk.meters / WALK_SPEED + floors * FLOOR_SECONDS + 2 * INSIDE_SECONDS,
  };
}

/** The longest stretch between two stops that no remote class takes up. */
function freeWindow(from: Stop, to: Stop, remote: readonly Stop[]): number {
  let best = 0;
  let cursor = from.end;
  for (const stop of remote.toSorted((a, b) => a.start - b.start)) {
    best = Math.max(best, Math.min(stop.start, to.start) - cursor);
    cursor = Math.max(cursor, stop.end);
  }
  return Math.max(best, to.start - cursor, 0);
}

function legBetween(campus: Campus, from: Stop, to: Stop, remote: Stop[]): Leg | null {
  if (from.place.kind !== "building" || to.place.kind !== "building") return null;
  const moved = travel(campus, from.place, to.place);
  const gap = to.start - from.end;
  const window = freeWindow(from, to, remote);
  const spare = window * 60 - moved.seconds;
  const minutes = moved.kind === "same-room" ? 0 : Math.max(1, Math.round(moved.seconds / 60));
  let level: LegLevel = "ok";
  if (moved.kind !== "same-room" && moved.seconds * HURRY > window * 60) level = "late";
  else if (moved.kind !== "same-room" && spare < TIGHT_MINUTES * 60) level = "tight";
  return {
    from,
    to,
    ...moved,
    minutes,
    gap,
    window,
    remote,
    level,
    direct: window <= Math.max(DIRECT_MINUTES, minutes + DIRECT_SPARE),
  };
}

/**
 * The legs of one day. A leg runs between two stops in buildings with nothing but remote classes between them: a
 * remote class is attended from wherever the student is, so the walk happens before or after it. A stop whose room
 * isn't known (or is off campus) breaks the chain, since nothing can be said about getting there or away. Stops
 * that overlap in time get no leg: that's a conflict, which the schedule shows on its own.
 */
export function planLegs(campus: Campus, stops: readonly Stop[]): Leg[] {
  const legs: Leg[] = [];
  let last: Stop | null = null;
  let remote: Stop[] = [];
  for (const stop of sortStops(stops)) {
    if (stop.place.kind === "remote") {
      if (last !== null) remote.push(stop);
      continue;
    }
    if (stop.place.kind !== "building") {
      last = null;
      remote = [];
      continue;
    }
    if (last !== null && stop.start >= last.end) {
      const leg = legBetween(campus, last, stop, remote);
      if (leg !== null) legs.push(leg);
    }
    if (last === null || stop.end >= last.end) last = stop;
    remote = [];
  }
  return legs;
}

export function sortStops(stops: readonly Stop[]): Stop[] {
  return stops.toSorted((a, b) => a.start - b.start || a.end - b.end || a.key.localeCompare(b.key));
}

/** The meetings of a schedule's chosen sections on one day of one session (`mini`; null when it has no minis). */
export function classStops(
  campus: Campus,
  entries: readonly ResolvedEntry[],
  day: Day,
  mini: number | null,
): Stop[] {
  const stops: Stop[] = [];
  for (const { course, entry, parts } of entries) {
    if (entry.hidden) continue;
    for (const part of parts) {
      if (!runsIn(part, mini)) continue;
      part.meetings.forEach((meeting, index) => {
        if (!isScheduled(meeting) || !meeting.days.includes(day)) return;
        stops.push({
          key: `${course.id}-${part.name}-${index}`,
          courseId: course.id,
          code: course.code,
          title: part.title ?? course.title,
          part: partName(part),
          color: entry.color,
          start: meeting.start,
          end: meeting.end,
          place: resolvePlace(campus, meeting.building, meeting.room, part.mode),
        });
      });
    }
  }
  return sortStops(stops);
}

/**
 * Every place a schedule's classes meet, whatever the day or the mini: one stop for each meeting of each chosen
 * section, in the schedule's order, saying when it meets. For seeing where everything is rather than for planning
 * walks, so a meeting with no set time is listed too.
 */
export function allClassStops(
  campus: Campus,
  entries: readonly ResolvedEntry[],
  minis: readonly { number: number; name: string }[] = [],
): Stop[] {
  const stops: Stop[] = [];
  for (const { course, entry, parts } of entries) {
    if (entry.hidden) continue;
    for (const part of parts) {
      const mini = minis.find((m) => m.number === part.mini)?.name ?? `Mini ${part.mini}`;
      part.meetings.forEach((meeting, index) => {
        const time = isScheduled(meeting)
          ? `${formatDays(meeting.days)} ${formatTimeRange(meeting.start, meeting.end)}`
          : "Time to be announced";
        stops.push({
          key: `${course.id}-${part.name}-${index}`,
          courseId: course.id,
          code: course.code,
          title: part.title ?? course.title,
          part: partName(part),
          color: entry.color,
          start: meeting.start ?? 0,
          end: meeting.end ?? 0,
          place: resolvePlace(campus, meeting.building, meeting.room, part.mode),
          when: part.mini === null ? time : `${time}, ${mini}`,
        });
      });
    }
  }
  return stops;
}

export function planDay(campus: Campus, day: Day, stops: readonly Stop[]): DayPlan {
  const legs = planLegs(campus, stops);
  return {
    day,
    stops: sortStops(stops),
    legs,
    walking: legs.reduce((sum, leg) => sum + (leg.direct ? leg.minutes : 0), 0),
  };
}

/** Each day of the week that has a class, Monday first. */
export function planWeek(
  campus: Campus,
  entries: readonly ResolvedEntry[],
  mini: number | null,
): DayPlan[] {
  const days: Day[] = [0, 1, 2, 3, 4, 5, 6];
  return days
    .map((day) => planDay(campus, day, classStops(campus, entries, day, mini)))
    .filter((plan) => plan.stops.length > 0);
}

/**
 * The sessions to plan walks for: each of the semester's minis when the schedule has a mini course (a mini's classes
 * meet only in its half, so the two halves have different days), else the whole semester as one.
 */
export function commuteSessions(
  entries: readonly ResolvedEntry[],
  minis: readonly { number: number }[],
): (number | null)[] {
  const hasMini = entries.some((e) => !e.entry.hidden && e.parts.some((p) => p.mini !== null));
  return hasMini && minis.length > 0 ? minis.map((m) => m.number) : [null];
}

/** Every rushed walk in a schedule, the ones that can't be made first, each listed once with its days. */
export function walkIssues(
  campus: Campus,
  entries: readonly ResolvedEntry[],
  minis: readonly { number: number }[],
): WalkIssue[] {
  const sessions = commuteSessions(entries, minis);
  const found = new Map<string, { leg: Leg; days: Set<Day>; minis: Set<number | null> }>();
  for (const mini of sessions) {
    for (const plan of planWeek(campus, entries, mini)) {
      for (const leg of plan.legs) {
        if (leg.level === "ok") continue;
        const key = `${leg.from.key}>${leg.to.key}>${leg.level}`;
        const issue = found.get(key) ?? {
          leg,
          days: new Set<Day>(),
          minis: new Set<number | null>(),
        };
        issue.days.add(plan.day);
        issue.minis.add(mini);
        found.set(key, issue);
      }
    }
  }
  return [...found.values()]
    .map(({ leg, days, minis: seen }): WalkIssue => {
      const all = seen.has(null) || sessions.every((mini) => seen.has(mini));
      return {
        level: leg.level === "late" ? "late" : "tight",
        leg,
        days: [...days].toSorted((a, b) => a - b),
        minis: all
          ? null
          : ([...seen].filter((m) => m !== null) as number[]).toSorted((a, b) => a - b),
      };
    })
    .toSorted(
      (a, b) =>
        Number(b.level === "late") - Number(a.level === "late") ||
        (a.days[0] ?? 0) - (b.days[0] ?? 0) ||
        a.leg.from.start - b.leg.from.start,
    );
}

/** An exam as a stop; null for one that was cancelled. */
export function examStop(
  campus: Campus,
  final: { courseId: string; code: string; title: string; color: number },
  exam: { start: number; end: number; location: string | null; mode: string | null },
): Stop | null {
  if (exam.mode === "Cancelled" || /^cancel/iu.test(exam.location ?? "")) return null;
  const place = examPlace(campus, exam.location, exam.mode);
  // The registrar lists an exam held in several rooms as a run of them ("DH 2210-DH 2315-DH A302").
  const rooms = (exam.location ?? "").split(/\s*[-,&]\s*/u).filter((part) => part !== "").length;
  return {
    key: `exam-${final.courseId}`,
    courseId: final.courseId,
    code: final.code,
    title: final.title,
    part: "Final exam",
    color: final.color,
    start: exam.start,
    end: exam.end,
    place,
    ...(place.kind === "building" && rooms > 1 ? { note: `one of ${rooms} rooms` } : {}),
  };
}

/** "45 min", "1 h", "1 h 20 min". */
export function formatMinutes(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** "250 m", "1.2 km". */
export function formatMeters(meters: number): string {
  return meters < 950 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
}
