/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import data from "./campus.json" with { type: "json" };
import { distance, findBuilding, indexCampus, type Building, type Campus } from "./campus.ts";
import { CAMPUS } from "./fixtures.ts";
import { walkBetween } from "./walk.ts";

function building(campus: Campus, code: string): Building {
  const found = findBuilding(campus, code);
  if (found === undefined) throw new Error(`no building ${code}`);
  return found;
}

describe("walkBetween on a made-up campus", () => {
  const [a, b, c, d, far] = ["A", "B", "C", "D", "FAR"].map((code) => building(CAMPUS, code));
  if (!a || !b || !c || !d || !far) throw new Error("fixture buildings");

  it("follows the path from one building's middle to the other's", () => {
    const walk = walkBetween(CAMPUS, a, b);
    expect(walk.rough).toBe(false);
    expect(walk.points[0]).toEqual(a.at);
    expect(walk.points.at(-1)).toEqual(b.at);
    // Out through the south wall, along the path, in through the south wall: longer than the straight line.
    expect(walk.meters).toBeGreaterThan(distance(a.at, b.at));
    expect(walk.meters).toBeLessThan(distance(a.at, b.at) + 60);
  });

  it("is the same length in both directions and is no walk within one building", () => {
    expect(walkBetween(CAMPUS, c, a).meters).toBeCloseTo(walkBetween(CAMPUS, a, c).meters, 3);
    expect(walkBetween(CAMPUS, b, b)).toEqual({ meters: 0, points: [], rough: false });
  });

  it("never uses a street that is closed to walkers", () => {
    const walk = walkBetween(CAMPUS, a, c);
    // The closed street runs a meter south of the path; the walk stays on the path's points.
    const south = Math.max(...walk.points.map((p) => p[1]));
    expect(south).toBeCloseTo(CAMPUS.points[1] as number, 6);
  });

  it("counts steps as longer than level ground", () => {
    const steps = walkBetween(CAMPUS, b, d);
    const flat = distance(b.at, d.at);
    // B to D is straight up the steps: 2000 millionths north of path length, counted one and a half times.
    expect(steps.meters).toBeGreaterThan(flat * 1.2);
    expect(steps.points).toHaveLength(4);
  });

  it("guesses from the straight line for a building beyond the paths", () => {
    const walk = walkBetween(CAMPUS, a, far);
    expect(walk.rough).toBe(true);
    expect(walk.meters).toBeCloseTo(distance(a.at, far.at) * 1.3, 6);
    expect(walk.points).toEqual([a.at, far.at]);
  });
});

describe("walkBetween on the real campus", () => {
  const campus = indexCampus(data);
  const meters = (from: string, to: string): number =>
    walkBetween(campus, building(campus, from), building(campus, to)).meters;

  it("puts neighbors a couple of minutes apart and Mellon Institute far from everything", () => {
    expect(meters("GHC", "NSH")).toBeLessThan(200);
    expect(meters("DH", "WEH")).toBeLessThan(200);
    expect(meters("GHC", "POS")).toBeGreaterThan(300);
    expect(meters("GHC", "POS")).toBeLessThan(550);
    expect(meters("WEH", "MI")).toBeGreaterThan(700);
    expect(meters("MI", "POS")).toBeGreaterThan(1000);
    expect(meters("MI", "POS")).toBeLessThan(1600);
  });

  it("reaches every building CMU Maps has floors for along real paths", () => {
    const gates = building(campus, "GHC");
    for (const other of campus.buildings.filter((b) => b.floors.length > 0)) {
      const walk = walkBetween(campus, gates, other);
      expect(`${other.code} ${walk.rough}`).toBe(`${other.code} false`);
      // No route is shorter than the straight line or absurdly longer.
      if (other.code !== "GHC") {
        expect(walk.meters).toBeGreaterThan(distance(gates.at, other.at) * 0.99);
        expect(walk.meters).toBeLessThan(distance(gates.at, other.at) * 2.2 + 150);
      }
    }
  });

  it("only guesses for buildings off the main campus", () => {
    const gates = building(campus, "GHC");
    const rough = campus.buildings
      .filter((b) => walkBetween(campus, gates, b).rough)
      .map((b) => b.code);
    expect(rough.toSorted()).toEqual(["M19", "MEL", "NR", "PE", "PTC", "RIC", "SQH"]);
  });

  it("knows the Schedule of Classes' spellings", () => {
    expect(findBuilding(campus, "ANS")?.name).toBe("Ansys Hall");
    expect(findBuilding(campus, "WQE")?.code).toBe("WQ");
    expect(findBuilding(campus, "ges")?.name).toBe("Gesling Stadium");
    expect(findBuilding(campus, "HMC")?.onMaps).toBe(false);
  });
});
