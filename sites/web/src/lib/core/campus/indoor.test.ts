/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import { distance } from "./campus.ts";
import { travel } from "./commute.ts";
import { CAMPUS, INDOOR_CAMPUS } from "./fixtures.ts";
import { FLOOR_METERS, findRoom, indexFloor, type Indoor } from "./indoor.ts";
import { directionsUrl, mapsUrl, resolvePlace, type BuildingPlace } from "./places.ts";
import { walkIndoors } from "./walk.ts";

const indoor = INDOOR_CAMPUS.indoor as Indoor;

function room(building: string, name: string | null, campus = INDOOR_CAMPUS): BuildingPlace {
  const place = resolvePlace(campus, building, name);
  if (place.kind !== "building") throw new Error(`${building} ${name} is ${place.kind}`);
  return place;
}

describe("the indoor data", () => {
  it("knows each room's floor, building and graph points", () => {
    expect(indoor.floors).toEqual(["", "A-1", "A-2", "B-3"]);
    const great = findRoom(indoor, "A", "210");
    expect([great?.floor, great?.building, great?.level, great?.nodes]).toEqual([
      "A-2",
      "A",
      "2",
      [5],
    ]);
    expect(indoor.buildings.get("A")?.levels.get("1")).toEqual([0, 1, 2, 6]);
    expect(indoor.buildings.has("C")).toBe(false);
  });

  it("counts stairs as a floor's worth and everything else by its length", () => {
    const { start, to, cost } = indoor.graph;
    const between = (a: number, b: number): number | undefined => {
      for (let edge = start[a] as number; edge < (start[a + 1] as number); edge++) {
        if (to[edge] === b) return cost[edge];
      }
      return undefined;
    };
    expect(between(2, 3)).toBe(FLOOR_METERS);
    expect(between(3, 2)).toBe(FLOOR_METERS);
    // A door joins a floor to the outdoors: its length, not a floor's.
    expect(between(6, 7)).toBeCloseTo(2.2264, 3);
    expect(between(0, 2)).toBeUndefined();
  });

  it("finds a room by its number or by one of CMU Maps' names for it", () => {
    expect(findRoom(indoor, "A", "101")?.name).toBe("101");
    expect(findRoom(indoor, "B", "MCCNMY")?.name).toBe("301");
    expect(findRoom(indoor, "B", "McConomy")?.name).toBe("301");
    expect(findRoom(indoor, "b", "McConomy")).toBeNull();
    expect(findRoom(indoor, "A", "Great Hall")?.name).toBe("210");
    expect(findRoom(indoor, "A", "GREA")?.name).toBe("210");
    expect(findRoom(indoor, "A", "999")).toBeNull();
    expect(findRoom(indoor, "A", "")).toBeNull();
    expect(findRoom(indoor, "C", "101")).toBeNull();
  });

  it("reads a floor's plan", () => {
    const plan = indexFloor(
      {
        floor: "A-2",
        origin: [40, -80],
        types: ["", "Corridor", "Stairs", "Inaccessible", "Classroom"],
        rooms: [
          [
            "201",
            4,
            12_500,
            10_500,
            [12_000, 10_000, 12_000, 11_000, 13_000, 11_000, 13_000, 10_000],
          ],
          ["", 1, 11_500, 10_500, [11_000, 10_000, 11_000, 11_000, 12_000, 11_000]],
          ["S1", 2, 11_500, 10_500, [11_000, 10_000, 11_000, 11_000, 12_000, 11_000]],
          ["X", 3, 11_500, 10_500, [11_000, 10_000, 11_000, 11_000, 12_000, 11_000]],
        ],
      },
      CAMPUS,
    );
    expect([plan.floor, plan.building, plan.level]).toEqual(["A-2", "A", "2"]);
    expect(plan.rooms.map((r) => r.kind)).toEqual(["room", "corridor", "stairs", "closed"]);
    expect(plan.rooms[0]?.outlines[0]).toHaveLength(4);
    expect(plan.rooms[0]?.at).toEqual(findRoom(indoor, "A", "201")?.at);
  });
});

describe("places with the indoor data", () => {
  it("take a room's floor from CMU Maps and keep the room itself", () => {
    const hall = room("B", "MCCNMY");
    expect([hall.floor, hall.spot?.name, hall.label]).toEqual(["3", "301", "B MCCNMY"]);
    // Without the data the name says nothing about the floor.
    expect(room("B", "MCCNMY", CAMPUS).floor).toBeNull();
    expect(room("B", "MCCNMY", CAMPUS).spot).toBeUndefined();
    expect(room("A", "999").spot).toBeUndefined();
  });

  it("link to the room by CMU Maps' name for it", () => {
    expect(mapsUrl(room("B", "MCCNMY"))).toBe("https://cmumaps.com/B-301");
    expect(directionsUrl(room("A", "101"), room("B", "MCCNMY"))).toBe(
      "https://cmumaps.com/B-301?src=A-101&dst=B-301",
    );
  });
});

describe("walkIndoors", () => {
  it("goes from room to room: down the stairs, out of the door and in at the other", () => {
    const walk = walkIndoors(INDOOR_CAMPUS, room("A", "201"), room("B", "301"));
    expect(walk?.levels).toEqual(["A-2", "A-2", "A-1", "A-1", "A-1", null, null, "B-3", "B-3"]);
    expect(walk?.points).toHaveLength(9);
    expect([walk?.rough, walk?.indoors, walk?.via]).toEqual([false, false, []]);
    // The stairs count a floor's worth on top of the ground covered.
    const flat = (walk?.points ?? []).reduce(
      (sum, p, i, all) => (i === 0 ? 0 : sum + distance(all[i - 1] ?? p, p)),
      0,
    );
    expect(walk?.meters).toBeCloseTo(flat + FLOOR_METERS, 2);
    // The same way back.
    expect(walkIndoors(INDOOR_CAMPUS, room("B", "301"), room("A", "201"))?.meters).toBeCloseTo(
      walk?.meters ?? 0,
      2,
    );
  });

  it("stays indoors between two rooms of one building", () => {
    const walk = walkIndoors(INDOOR_CAMPUS, room("A", "101"), room("A", "210"));
    expect(walk?.levels).toEqual(["A-1", "A-1", "A-1", "A-2", "A-2", "A-2"]);
    expect(walk?.indoors).toBe(true);
  });

  it("starts from the floor for a room CMU Maps doesn't have, with the corridors allowed for", () => {
    const known = walkIndoors(INDOOR_CAMPUS, room("A", "101"), room("B", "301"));
    const unknown = walkIndoors(INDOOR_CAMPUS, room("A", "199"), room("B", "301"));
    // Room 199 would be on the first floor: the route leaves from the point of that floor nearest the door.
    expect(unknown?.levels?.[0]).toBe("A-1");
    expect(unknown?.points.length).toBeLessThan(known?.points.length ?? 0);
    const door = walkIndoors(INDOOR_CAMPUS, room("A", null), room("B", "301"));
    expect(unknown?.meters).toBeCloseTo(door?.meters ?? 0, 6);
    expect((unknown?.meters ?? 0) - 52).toBeLessThan(known?.meters ?? 0);
  });

  it("reaches a building without floors by the outdoor point at its wall", () => {
    const walk = walkIndoors(INDOOR_CAMPUS, room("B", "301"), room("C", "210"));
    expect(walk?.levels?.slice(-2)).toEqual([null, null]);
    expect(walk?.points.at(-1)).toEqual(room("C", "210").building.at);
    expect(walk?.indoors).toBe(false);
    // Room 210 of a building entered on its first floor: a floor of stairs and the corridors on top of the way.
    const ground = walkIndoors(INDOOR_CAMPUS, room("B", "301"), room("C", "110"));
    expect((walk?.meters ?? 0) - (ground?.meters ?? 0)).toBeCloseTo(FLOOR_METERS, 6);
  });

  it("is null without the indoor data or without a way through", () => {
    expect(walkIndoors(CAMPUS, room("A", "101", CAMPUS), room("B", "301", CAMPUS))).toBeNull();
    expect(walkIndoors(INDOOR_CAMPUS, room("A", "101"), room("FAR", "1"))).toBeNull();
  });
});

describe("travel with the indoor data", () => {
  it("is the route's length at walking pace, with nothing added", () => {
    const from = room("A", "201");
    const to = room("B", "301");
    const moved = travel(INDOOR_CAMPUS, from, to);
    expect(moved.kind).toBe("walk");
    expect(moved.walk?.levels).toBeDefined();
    expect(moved.seconds).toBeCloseTo((moved.walk?.meters ?? 0) / 1.3, 6);
    const inside = travel(INDOOR_CAMPUS, room("A", "101"), room("A", "210"));
    expect([inside.kind, inside.walk?.indoors]).toEqual(["inside", true]);
    expect(travel(INDOOR_CAMPUS, room("A", "101"), room("A", "101")).kind).toBe("same-room");
  });

  it("falls back to the outdoor estimate where the graph doesn't reach", () => {
    const moved = travel(INDOOR_CAMPUS, room("A", "101"), room("FAR", "1"));
    expect([moved.kind, moved.walk?.rough, moved.walk?.levels]).toEqual(["walk", true, undefined]);
  });
});
