/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import data from "../../core/campus/campus.json" with { type: "json" };
import { indexCampus } from "../../core/campus/campus.ts";
import { planDay, planLegs, type Stop, type WalkIssue } from "../../core/campus/commute.ts";
import { INDOOR_CAMPUS } from "../../core/campus/fixtures.ts";
import { resolvePlace } from "../../core/campus/places.ts";
import {
  daySummary,
  issueText,
  legId,
  legText,
  longestDirect,
  mapPins,
  mapRoutes,
  placeNote,
  placesSummary,
  shownFloors,
} from "./commute-view.ts";

const campus = indexCampus(data);
const at = (hour: number, minute = 0): number => hour * 60 + minute;

function stop(code: string, where: string, start: number, end = start + 50): Stop {
  const [building = "", room = ""] = where.split(" ");
  return {
    key: code,
    courseId: code.replace("-", ""),
    code,
    title: code,
    part: "Lec 1",
    color: 2,
    start,
    end,
    place:
      where === "remote"
        ? resolvePlace(campus, "CMU", "REMOTE")
        : resolvePlace(campus, building, room),
  };
}
const first = (stops: Stop[]) => {
  const [leg] = planLegs(campus, stops);
  if (leg === undefined) throw new Error("no leg");
  return leg;
};

describe("legText", () => {
  it("says how long a walk is and how it sits in the gap", () => {
    const easy = legText(
      first([stop("15-122", "GHC 4401", at(9)), stop("21-241", "NSH 3002", at(10))]),
    );
    expect(easy.main).toMatch(/^About \d min walk \(\d+ m\)$/u);
    expect([easy.note, easy.tone]).toEqual(["10 min gap between classes", "ok"]);

    const late = legText(
      first([stop("15-122", "POS 153", at(9)), stop("21-241", "MI 348", at(10))]),
    );
    expect(late.note).toMatch(/^10 min gap between classes: about \d+ min late$/u);
    expect(late.tone).toBe("late");

    const tight = legText(
      first([stop("15-122", "DH 2315", at(9)), stop("21-241", "TEP 3500", at(10))]),
    );
    expect(tight.note).toMatch(/^10 min gap between classes: (?:\d min|no time) to spare$/u);
    expect(tight.tone).toBe("tight");

    const hurried = legText(
      first([stop("15-122", "POS 153", at(9)), stop("21-241", "TEP 2700", at(9, 59))]),
    );
    expect([hurried.note, hurried.tone]).toEqual([
      "9 min gap between classes: only in a hurry",
      "tight",
    ]);
  });

  it("is quiet about a walk with time to spend in between", () => {
    const free = legText(
      first([stop("15-122", "GHC 4401", at(9)), stop("21-241", "POS 153", at(12))]),
    );
    expect([free.note, free.tone]).toEqual(["2 h 10 min gap between classes", "quiet"]);
  });

  it("covers rooms in one building, one room, and a remote class in between", () => {
    expect(
      legText(first([stop("15-122", "DH A302", at(9)), stop("21-241", "DH 2315", at(10))])).main,
    ).toBe("About 2 min, same building");
    expect(
      legText(first([stop("15-122", "DH 2315", at(9)), stop("21-241", "DH 2315", at(10))])).main,
    ).toBe("Same room");
    const around = legText(
      first([
        stop("15-122", "POS 153", at(9)),
        stop("05-391", "remote", at(10)),
        stop("21-241", "MI 348", at(11)),
      ]),
    );
    expect(around.note).toMatch(/^10 min clear around 05-391 \(remote\): about \d+ min late$/u);
  });

  it("owns up to a guess for a building off the main campus", () => {
    const far = legText(
      first([stop("15-122", "GHC 4401", at(9)), stop("53-371", "PTC 3301", at(11))]),
    );
    expect(far.main).toMatch(/^About \d+ min walk$/u);
    expect(far.note).toContain("A rough guess: one of them is off the main campus");
  });
});

describe("the map's markers and routes", () => {
  const stops = [
    stop("15-122", "POS 153", at(9)),
    stop("05-391", "remote", at(10)),
    stop("21-241", "MI 348", at(11)),
    stop("76-101", "MI 355", at(12)),
  ];
  const plan = planDay(campus, 0, stops);

  it("number the stops in a day's order and skip the ones without a building", () => {
    expect(mapPins(plan.stops).map((p) => [p.id, p.building, p.label, p.color])).toEqual([
      ["15-122", "POS", "1", 2],
      ["21-241", "MI", "3", 2],
      ["76-101", "MI", "4", 2],
    ]);
    expect(mapPins(plan.stops)[0]?.title).toBe("1. 15-122 Lec 1, POS 153, 9:00 AM");
  });

  it("draw only the walks between buildings", () => {
    const routes = mapRoutes(plan.legs);
    expect(routes.map((r) => [r.id, r.tone])).toEqual([["15-122>21-241", "late"]]);
    expect(routes[0]?.title).toMatch(/^POS 153 to MI 348, about \d+ min$/u);
    expect(routes[0]?.points.length).toBeGreaterThan(10);
    expect(plan.legs.map(legId)).toEqual(["15-122>21-241", "21-241>76-101"]);
  });

  it("sum up a day and find the week's longest back-to-back walk", () => {
    expect(daySummary(plan)).toMatch(/^4 classes, about \d+ min of walking between them$/u);
    expect(daySummary(planDay(campus, 0, [stop("15-122", "POS 153", at(9))]))).toBe("1 class");
    expect(daySummary(planDay(campus, 0, stops.slice(0, 2)), "exam")).toBe("2 exams");
    const longest = longestDirect([plan, { ...plan, day: 2 }]);
    expect([longest?.leg.to.code, longest?.days]).toEqual(["21-241", [0, 2]]);
    expect(longestDirect([planDay(campus, 0, [stops[0] as Stop])])).toBeNull();
  });
});

describe("every place at once", () => {
  it("counts the meetings and their buildings, and says when each meets on its marker", () => {
    const stops = [
      { ...stop("15-122", "POS 153", at(9)), when: "MW 9:00 AM" },
      stop("21-241", "POS 152", at(10)),
      stop("76-101", "MI 348", at(11)),
      stop("05-391", "remote", at(12)),
    ];
    expect(placesSummary(stops)).toBe("4 class meetings in 2 buildings");
    expect(placesSummary(stops.slice(0, 1))).toBe("1 class meeting in 1 building");
    expect(placesSummary(stops.slice(3))).toBe("1 class meeting");
    expect(mapPins(stops)[0]?.title).toBe("1. 15-122 Lec 1, POS 153, MW 9:00 AM");
  });
});

describe("a marker's details", () => {
  const one = {
    ...stop("15-122", "POS 153", at(9)),
    title: "Principles of Imperative Computation",
  };

  it("say which class it is, when it meets and what its room is in", () => {
    expect(mapPins([one])[0]?.detail).toEqual({
      heading: "15-122 Lec 1",
      name: "Principles of Imperative Computation",
      when: "9:00\u20139:50 AM",
      room: "POS 153",
      place: "Posner Hall",
    });
    expect(mapPins([{ ...one, when: "MWF 9:00 AM, Mini 3" }])[0]?.detail?.when).toBe(
      "MWF 9:00 AM, Mini 3",
    );
    // A stop with no title of its own (the tests' stops) leaves the line out.
    expect(mapPins([stop("15-122", "POS 153", at(9))])[0]?.detail?.name).toBe("");
  });

  it("name the day of a stop that has one of its own, as an exam does", () => {
    const [pin] = mapPins([one], new Map([["15-122", "Monday, December 14"]]));
    expect(pin?.title).toBe("1. 15-122 Lec 1, POS 153, Monday, December 14, 9:00 AM");
    expect(pin?.detail?.when).toBe("Monday, December 14, 9:00\u20139:50 AM");
  });

  it("put the room's other name, its floor and a note after the building", () => {
    expect(placeNote(one)).toBe("Posner Hall");
    expect(placeNote({ ...one, note: "one of 3 rooms" })).toBe("Posner Hall, one of 3 rooms");
    expect(placeNote(stop("05-391", "remote", at(12)))).toBe("");
    const inside = { ...one, place: resolvePlace(INDOOR_CAMPUS, "A", "201") };
    expect(placeNote(inside)).toMatch(/, floor 2$/u);
  });
});

describe("issueText", () => {
  it("names the rooms, the days and how short the time is", () => {
    const leg = first([stop("15-122", "POS 153", at(9)), stop("21-241", "MI 348", at(10))]);
    const issue: WalkIssue = { level: "late", leg, days: [0, 2], minis: null };
    const text = issueText(issue, (n) => `Mini ${n}`);
    expect(text.main).toBe("POS 153 to MI 348");
    expect(text.note).toMatch(/^Mon, Wed: about \d+ min walk in a 10 min gap$/u);
    expect(issueText({ ...issue, minis: [1] }, (n) => `Mini ${n}`).note).toMatch(
      /^Mon, Wed \(Mini 1\): /u,
    );
  });
});

describe("with the inside of the buildings", () => {
  const inside = (code: string, where: string, start: number): Stop => {
    const [building = "", room = ""] = where.split(" ");
    return { ...stop(code, "GHC 4401", start), place: resolvePlace(INDOOR_CAMPUS, building, room) };
  };
  const stops = [
    inside("15-122", "A 201", at(9)),
    inside("21-241", "B 301", at(10)),
    inside("76-101", "C 110", at(11)),
    inside("33-141", "A 101", at(15)),
    inside("33-142", "A 210", at(16)),
  ];
  const plan = planDay(INDOOR_CAMPUS, 0, stops);

  it("puts a marker in its room and a route on its floors", () => {
    const [first, , third] = mapPins(plan.stops);
    expect([first?.room?.floor, first?.room?.name]).toEqual(["A-2", "201"]);
    // Gamma Center has no floors in the data: its marker stays on the building.
    expect(third?.room).toBeUndefined();
    const routes = mapRoutes(plan.legs);
    expect(routes[0]?.levels).toEqual([
      "A-2",
      "A-2",
      "A-1",
      "A-1",
      "A-1",
      null,
      null,
      "B-3",
      "B-3",
    ]);
    // A move between two rooms of one building is a route too.
    expect(routes.map((r) => r.id)).toContain("33-141>33-142");
  });

  it("says when a walk never goes outdoors", () => {
    const within = plan.legs.find((leg) => leg.to.code === "33-142");
    const across = plan.legs.find((leg) => leg.to.code === "21-241");
    if (within === undefined || across === undefined) throw new Error("legs");
    expect(legText(within).route).toBeNull();
    expect(legText(across).route).toBeNull();
    const indoors = { ...across, walk: { ...across.walk!, indoors: true, via: ["NSH"] } };
    expect(legText(indoors).route).toBe("Indoors all the way, through NSH");
    const passing = { ...across, walk: { ...across.walk!, via: ["NSH", "WEH"] } };
    expect(legText(passing).route).toBe("Through NSH and WEH");
  });

  it("chooses the floor each building shows", () => {
    // Nothing selected: each building shows its first stop's floor.
    expect([...shownFloors(plan.stops, plan.legs, null, {})]).toEqual([
      ["A", "2"],
      ["B", "3"],
    ]);
    // A selected walk between two rooms of Alpha Hall shows where it starts; a picked floor outranks everything.
    expect(shownFloors(plan.stops, plan.legs, "33-141>33-142", {}).get("A")).toBe("1");
    expect(shownFloors(plan.stops, plan.legs, "33-141", {}).get("A")).toBe("1");
    // A room the data lacks still shows the floor its number names, when the building has that floor.
    const missing = [inside("15-150", "A 299", at(9)), inside("15-151", "A 999", at(10))];
    expect([...shownFloors(missing, [], null, {})]).toEqual([["A", "2"]]);
    expect(shownFloors(plan.stops, plan.legs, "33-141", { A: "2", D: "1" })).toEqual(
      new Map([
        ["A", "2"],
        ["D", "1"],
        ["B", "3"],
      ]),
    );
  });
});
