/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import data from "../../core/campus/campus.json" with { type: "json" };
import { indexCampus } from "../../core/campus/campus.ts";
import { planDay, planLegs, type Stop, type WalkIssue } from "../../core/campus/commute.ts";
import { resolvePlace } from "../../core/campus/places.ts";
import {
  daySummary,
  issueText,
  legId,
  legText,
  longestDirect,
  mapPins,
  mapRoutes,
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
    expect([easy.note, easy.tone]).toEqual(["10 min between them", "ok"]);

    const late = legText(
      first([stop("15-122", "POS 153", at(9)), stop("21-241", "MI 348", at(10))]),
    );
    expect(late.note).toMatch(/^10 min between them: about \d+ min late$/u);
    expect(late.tone).toBe("late");

    const tight = legText(
      first([stop("15-122", "DH 2315", at(9)), stop("21-241", "TEP 3500", at(10))]),
    );
    expect(tight.note).toMatch(/^10 min between them: (?:\d min|no time) to spare$/u);
    expect(tight.tone).toBe("tight");

    const hurried = legText(
      first([stop("15-122", "POS 153", at(9)), stop("21-241", "TEP 2700", at(9, 59))]),
    );
    expect([hurried.note, hurried.tone]).toEqual(["9 min between them: only in a hurry", "tight"]);
  });

  it("is quiet about a walk with time to spend in between", () => {
    const free = legText(
      first([stop("15-122", "GHC 4401", at(9)), stop("21-241", "POS 153", at(12))]),
    );
    expect([free.note, free.tone]).toEqual(["2 h 10 min between them", "quiet"]);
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
