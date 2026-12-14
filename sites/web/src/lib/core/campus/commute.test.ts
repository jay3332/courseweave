/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import { indexTerm } from "../data.ts";
import { buildScheduleView } from "../state/schedule-view.ts";
import type { Schedule } from "../state/store.ts";
import type { Course, Day, Section, TermData } from "../types.ts";
import data from "./campus.json" with { type: "json" };
import { indexCampus } from "./campus.ts";
import {
  allClassStops,
  classStops,
  commuteSessions,
  examStop,
  formatMeters,
  formatMinutes,
  planLegs,
  planWeek,
  travel,
  walkIssues,
  type Stop,
} from "./commute.ts";
import { resolvePlace, type BuildingPlace } from "./places.ts";

const campus = indexCampus(data);

/** A stop in a room ("GHC 4401"), or at a place that isn't one ("remote", "tba", "off"). */
function stop(code: string, where: string, start: number, end = start + 50): Stop {
  const [building = "", room = ""] = where.split(" ");
  const place =
    where === "remote"
      ? resolvePlace(campus, "CMU", "REMOTE")
      : where === "tba"
        ? resolvePlace(campus, null, null)
        : where === "off"
          ? resolvePlace(campus, "OFF", "PITT")
          : resolvePlace(campus, building, room === "" ? null : room);
  return {
    key: code,
    courseId: code,
    code,
    title: code,
    part: "Lec 1",
    color: 0,
    start,
    end,
    place,
  };
}
const at = (hour: number, minute = 0): number => hour * 60 + minute;
const room = (where: string): BuildingPlace => {
  const [building = "", name = ""] = where.split(" ");
  const place = resolvePlace(campus, building, name);
  if (place.kind !== "building") throw new Error(where);
  return place;
};

describe("travel", () => {
  it("allows the walk, the floors at both ends and the corridors inside", () => {
    // Gates opens on 4 and Wean on 5: 7500 is two floors up, so 40 seconds on top of the walk and the corridors.
    const moved = travel(campus, room("GHC 4401"), room("WEH 7500"));
    expect(moved.kind).toBe("walk");
    expect(moved.seconds).toBeCloseTo((moved.walk?.meters ?? 0) / 1.3 + 40 + 80, 6);
    expect(moved.seconds / 60).toBeGreaterThan(3);
    expect(moved.seconds / 60).toBeLessThan(6);
  });

  it("allows the corridor and the stairs within a building, and nothing for the same room", () => {
    expect(travel(campus, room("DH A302"), room("DH 2315"))).toEqual({
      kind: "inside",
      walk: null,
      seconds: 100,
    });
    expect(travel(campus, room("GHC 4401"), room("GHC 4307")).seconds).toBe(60);
    expect(travel(campus, room("GHC 4401"), room("GHC 4401"))).toEqual({
      kind: "same-room",
      walk: null,
      seconds: 0,
    });
    // An elevator makes more than four floors no slower than four.
    expect(travel(campus, room("GHC 4401"), room("GHC 9101")).seconds).toBe(140);
  });
});

describe("planLegs", () => {
  it("marks a walk that can't be made in the time, one that is a rush, and one that is easy", () => {
    const [far, near] = planLegs(campus, [
      stop("a", "POS 153", at(9)),
      stop("b", "MI 348", at(10)),
      stop("c", "GHC 4401", at(13)),
      stop("d", "NSH 3002", at(14)),
    ]).filter((leg) => leg.from.key !== "b");
    expect([far?.level, far?.gap, far?.direct]).toEqual(["late", 10, true]);
    expect(far?.minutes).toBeGreaterThan(13);
    expect([near?.level, near?.gap, near?.direct]).toEqual(["ok", 10, true]);
    expect(near?.minutes).toBeLessThan(5);

    // Doherty to Tepper is more than seven minutes room to room: it fits in ten, with little to spare.
    const [tight] = planLegs(campus, [stop("a", "DH 2315", at(9)), stop("b", "TEP 3500", at(10))]);
    expect(tight?.level).toBe("tight");
    // A walk a little longer than the gap is still only a rush: hurrying makes it. Much longer, and nothing does.
    const [hurried] = planLegs(campus, [
      stop("a", "POS 153", at(9)),
      stop("b", "TEP 2700", at(9, 59)),
    ]);
    expect(hurried?.minutes).toBeGreaterThan(9);
    expect([hurried?.gap, hurried?.level]).toEqual([9, "tight"]);
  });

  it("doesn't call a walk direct when there's an hour or more to spend in between", () => {
    const [leg] = planLegs(campus, [stop("a", "GHC 4401", at(9)), stop("b", "POS 153", at(11))]);
    expect([leg?.gap, leg?.window, leg?.direct, leg?.level]).toEqual([70, 70, false, "ok"]);
    // A long walk makes a longer gap direct: there's nowhere else to go in the time.
    const [long] = planLegs(campus, [stop("a", "POS 153", at(9)), stop("b", "MI 348", at(10, 30))]);
    expect([long?.gap, long?.direct, long?.level]).toEqual([40, false, "ok"]);
    const [shorter] = planLegs(campus, [
      stop("a", "POS 153", at(9)),
      stop("b", "MI 348", at(10, 20)),
    ]);
    expect([shorter?.gap, shorter?.direct]).toEqual([30, true]);
  });

  it("walks around a remote class rather than to it", () => {
    const legs = planLegs(campus, [
      stop("a", "POS 153", at(9)),
      stop("r", "remote", at(10)),
      stop("b", "MI 348", at(11)),
    ]);
    expect(legs).toHaveLength(1);
    const [leg] = legs;
    // Seventy minutes apart, but only ten clear on either side of the remote class: not enough for the walk.
    expect([leg?.from.key, leg?.to.key, leg?.gap, leg?.window, leg?.level]).toEqual([
      "a",
      "b",
      70,
      10,
      "late",
    ]);
    expect(leg?.remote.map((s) => s.key)).toEqual(["r"]);

    const [roomy] = planLegs(campus, [
      stop("a", "POS 153", at(9)),
      stop("r", "remote", at(10, 30), at(11)),
      stop("b", "MI 348", at(11, 10)),
    ]);
    expect([roomy?.window, roomy?.level]).toEqual([40, "ok"]);
  });

  it("says nothing about getting to or from a class whose room isn't known", () => {
    expect(
      planLegs(campus, [
        stop("a", "GHC 4401", at(9)),
        stop("x", "tba", at(10)),
        stop("b", "MI 348", at(11)),
      ]),
    ).toEqual([]);
    expect(
      planLegs(campus, [
        stop("a", "GHC 4401", at(9)),
        stop("x", "off", at(10)),
        stop("b", "MI 348", at(11)),
      ]),
    ).toEqual([]);
    expect(planLegs(campus, [stop("r", "remote", at(9)), stop("b", "MI 348", at(10))])).toEqual([]);
  });

  it("skips classes that overlap and goes on from the one that ends last", () => {
    const legs = planLegs(campus, [
      stop("a", "GHC 4401", at(9), at(10, 20)),
      stop("b", "WEH 7500", at(9, 30), at(10)),
      stop("c", "DH 2315", at(10, 30)),
    ]);
    expect(legs.map((leg) => `${leg.from.key}>${leg.to.key}`)).toEqual(["a>c"]);
  });

  it("is no move at all for two classes in one room", () => {
    const [leg] = planLegs(campus, [
      stop("a", "GHC 4401", at(9)),
      stop("b", "GHC 4401", at(9, 50)),
    ]);
    expect([leg?.kind, leg?.minutes, leg?.gap, leg?.level]).toEqual(["same-room", 0, 0, "ok"]);
  });
});

const section = (
  name: string,
  days: Day[],
  start: number,
  where: string,
  extra: Partial<Section> = {},
): Section => {
  const [building = null, room = null] = where === "" ? [] : where.split(" ");
  return {
    name,
    kind: "lecture",
    parent: null,
    mini: null,
    mode: "IPE",
    instructors: [],
    meetings: [{ days, start, end: start + 50, building, room }],
    ...extra,
  };
};
const course = (id: string, sections: Section[]): Course => ({
  id,
  code: `${id.slice(0, 2)}-${id.slice(2)}`,
  title: `Course ${id}`,
  units: 12,
  dept: "CS",
  level: "U",
  instructors: [],
  sections,
  crossListed: [],
});
const MINIS = [
  { number: 1, name: "Mini 1", start: "2026-08-24", end: "2026-10-09" },
  { number: 2, name: "Mini 2", start: "2026-10-19", end: "2026-12-04" },
];

function view(courses: Course[], hidden: string[] = []) {
  const termData: TermData = {
    term: {
      id: "F26",
      name: "Fall 2026",
      season: "fall",
      year: 2026,
      minis: MINIS,
      classesBegin: "2026-08-24",
      classesEnd: "2026-12-04",
      noClasses: [],
    },
    courses,
  };
  const schedule: Schedule = {
    id: "s",
    termId: "F26",
    name: "Schedule 1",
    createdAt: 0,
    updatedAt: 0,
    entries: courses.map((c, i) => ({
      courseId: c.id,
      section: c.sections.find((s) => s.parent === null)?.name ?? null,
      child: c.sections.find((s) => s.parent !== null)?.name ?? null,
      passFail: false,
      color: i,
      hidden: hidden.includes(c.id),
    })),
  };
  return buildScheduleView(schedule, indexTerm(termData));
}

describe("a schedule's walks", () => {
  const courses = [
    course("15122", [
      section("1", [0, 2], at(9), "POS 153"),
      section("A", [4], at(9), "GHC 4215", { kind: "section", parent: "1" }),
    ]),
    course("21241", [section("1", [0, 2, 4], at(10), "MI 348")]),
    course("76101", [section("A", [1, 3], at(9), "", { kind: "section" })]),
  ];

  it("lists each day's classes in order with where they are", () => {
    const { placed } = view(courses);
    const monday = classStops(campus, placed, 0, null);
    expect(monday.map((s) => `${s.code} ${s.part} ${s.place.label}`)).toEqual([
      "15-122 Lec 1 POS 153",
      "21-241 Lec 1 MI 348",
    ]);
    const friday = classStops(campus, placed, 4, null);
    expect(friday.map((s) => `${s.part} ${s.place.label}`)).toEqual([
      "Rec A GHC 4215",
      "Lec 1 MI 348",
    ]);
    expect(classStops(campus, placed, 1, null)[0]?.place.kind).toBe("tba");
    expect(classStops(campus, placed, 5, null)).toEqual([]);
  });

  it("plans the days that have classes and adds up the direct walking", () => {
    const week = planWeek(campus, view(courses).placed, null);
    expect(week.map((plan) => plan.day)).toEqual([0, 1, 2, 3, 4]);
    const [monday, tuesday] = week;
    expect(monday?.legs).toHaveLength(1);
    expect(monday?.walking).toBe(monday?.legs[0]?.minutes);
    expect(tuesday?.legs).toEqual([]);
    expect(tuesday?.walking).toBe(0);
  });

  it("lists a rush once with every day it happens, the impossible ones first", () => {
    const issues = walkIssues(campus, view(courses).placed, MINIS);
    expect(
      issues.map((i) => [i.level, i.leg.from.place.label, i.leg.to.place.label, i.days, i.minis]),
    ).toEqual([
      ["late", "POS 153", "MI 348", [0, 2], null],
      // Gates to Mellon Institute takes a little over the ten minutes: a hurry makes it.
      ["tight", "GHC 4215", "MI 348", [4], null],
    ]);
  });

  it("leaves hidden courses out", () => {
    const { placed } = view(courses, ["21241"]);
    expect(walkIssues(campus, placed, MINIS)).toEqual([]);
  });

  it("lists every place the classes meet, whatever the day", () => {
    const { placed } = view(courses);
    expect(
      allClassStops(campus, placed).map((s) => `${s.code} ${s.part}: ${s.when}: ${s.place.label}`),
    ).toEqual([
      "15-122 Lec 1: MW 9:00\u20139:50 AM: POS 153",
      "15-122 Rec A: F 9:00\u20139:50 AM: GHC 4215",
      "21-241 Lec 1: MWF 10:00\u201310:50 AM: MI 348",
      "76-101 Sec A: TR 9:00\u20139:50 AM: Room to be announced",
    ]);
    // The same key as a day's stop for that meeting, and nothing for a hidden course.
    expect(allClassStops(campus, placed)[0]?.key).toBe(classStops(campus, placed, 0, null)[0]?.key);
    expect(allClassStops(campus, view(courses, ["21241"]).placed)).toHaveLength(3);

    const odd = [
      course("70100", [section("A1", [0], at(10), "MI 348", { kind: "section", mini: 1 })]),
      course("99101", [
        {
          ...section("A", [], at(10), "TEP 2700", { kind: "section" }),
          meetings: [{ days: [], start: null, end: null, building: "TEP", room: "2700" }],
        },
      ]),
    ];
    expect(
      allClassStops(campus, view(odd).placed, MINIS).map((s) => `${s.when}: ${s.place.label}`),
    ).toEqual(["M 10:00\u201310:50 AM, Mini 1: MI 348", "Time to be announced: TEP 2700"]);
  });

  it("plans each mini on its own when the schedule has a mini course", () => {
    const withMinis = [
      course("15122", [section("1", [0], at(9), "POS 153")]),
      course("70100", [section("A1", [0], at(10), "MI 348", { kind: "section", mini: 1 })]),
      course("70200", [section("A2", [0], at(10), "POS 152", { kind: "section", mini: 2 })]),
    ];
    const { placed } = view(withMinis);
    expect(commuteSessions(placed, MINIS)).toEqual([1, 2]);
    expect(commuteSessions(view(courses).placed, MINIS)).toEqual([null]);
    expect(classStops(campus, placed, 0, 1).map((s) => s.code)).toEqual(["15-122", "70-100"]);
    expect(classStops(campus, placed, 0, 2).map((s) => s.code)).toEqual(["15-122", "70-200"]);
    const issues = walkIssues(campus, placed, MINIS);
    expect(issues.map((i) => [i.level, i.leg.to.code, i.minis])).toEqual([["late", "70-100", [1]]]);
  });
});

describe("exams and wording", () => {
  it("makes an exam a stop, unless it was cancelled", () => {
    const final = { courseId: "15122", code: "15-122", title: "Principles", color: 3 };
    const exam = { start: at(13), end: at(16), location: "DH 2210-DH 2315", mode: "In Person" };
    const made = examStop(campus, final, exam);
    expect([made?.part, made?.place.label, made?.start, made?.color]).toEqual([
      "Final exam",
      "DH 2210",
      780,
      3,
    ]);
    expect(made?.note).toBe("one of 2 rooms");
    expect(examStop(campus, final, { ...exam, location: "DH 2315" })?.note).toBeUndefined();
    expect(examStop(campus, final, { ...exam, mode: "Cancelled" })).toBeNull();
    expect(examStop(campus, final, { ...exam, location: "CANCELED 22oct2026" })).toBeNull();
    expect(examStop(campus, final, { ...exam, location: null })?.place.kind).toBe("tba");
  });

  it("writes minutes and meters the short way", () => {
    expect([formatMinutes(7), formatMinutes(60), formatMinutes(80)]).toEqual([
      "7 min",
      "1 h",
      "1 h 20 min",
    ]);
    expect([formatMeters(244), formatMeters(949), formatMeters(1240)]).toEqual([
      "240 m",
      "950 m",
      "1.2 km",
    ]);
  });
});
