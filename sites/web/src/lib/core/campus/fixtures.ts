// A small made-up campus for tests: three buildings in a row joined by one path, one building off to the north
// that only steps or a long way round reach, and one far beyond the paths. Only tests import this module.
import { indexCampus, withIndoor, type Campus, type CampusData } from "./campus.ts";
import { indexIndoor, type IndoorData } from "./indoor.ts";

/** A square outline `size` across, centered on a point; all in millionths of a degree north and east. */
function square(north: number, east: number, size = 400): number[] {
  const h = size / 2;
  return [north - h, east - h, north - h, east + h, north + h, east + h, north + h, east - h];
}

/**
 * Path points (north, east): 0-3 run west to east along north 1000, touching the south walls of A (east 1000),
 * B (east 4000) and C (east 9000). D sits north of B at north 3000: point 4 is at its south wall, reached from point
 * 1 by steps (way 2) or from point 3 by a path that goes around (way 3). Way 4 is a street nobody may walk, joining
 * A and C directly along a shortcut that mustn't be used.
 */
export const DATA: CampusData = {
  asOf: "2026-01-01",
  origin: [40, -80],
  box: [40, -80, 40.02, -79.98],
  aliases: { BEE: "B" },
  buildings: [
    {
      code: "A",
      name: "Alpha Hall",
      at: [1200, 1000],
      shape: [square(1200, 1000)],
      floors: ["A", "1", "2", "3"],
      entry: "1",
    },
    {
      code: "B",
      name: "Beta Hall",
      at: [1200, 4000],
      shape: [square(1200, 4000)],
      floors: ["1", "2", "3", "4", "5"],
      entry: "3",
    },
    { code: "C", name: "Gamma Center", at: [1200, 9000], shape: [square(1200, 9000)] },
    { code: "D", name: "Delta House", at: [3200, 4000], shape: [square(3200, 4000)], extra: true },
    {
      code: "FAR",
      name: "Far Annex",
      at: [90_000, 90_000],
      shape: [square(90_000, 90_000)],
      extra: true,
    },
  ],
  nodes: [
    1000,
    1000, // 0: A's south wall
    1000,
    4000, // 1: B's south wall
    1000,
    6500, // 2: between B and C
    1000,
    9000, // 3: C's south wall
    3000,
    4000, // 4: D's south wall
    2000,
    6500, // 5: on the path around to D
    990,
    1000, // 6: the closed street, just south of A
    990,
    9000, // 7: and of C
  ],
  ways: [
    [0, 0, 1, 2, 3],
    [1, 1, 4],
    [0, 2, 5, 4],
    [4, 6, 7],
  ],
};

export const CAMPUS: Campus = indexCampus(DATA);

/** A graph point: north and east as in DATA (millionths), its floor (0 outdoors) and its room (0 for none). */
function at(north: number, east: number, floor: number, room = 0): number[] {
  return [north * 10, east * 10, floor, room];
}

/**
 * The inside of the made-up campus. Alpha Hall has two floors joined by stairs (points 2 and 3) and a door in its
 * south wall (point 6 to the path's point 7); Beta Hall has one room on its third floor behind a door (9); Gamma
 * Center has no floors here, only the outdoor point at its wall (11).
 */
export const INDOOR_DATA: IndoorData = {
  asOf: "2026-01-02",
  origin: [40, -80],
  floors: ["A-1", "A-2", "B-3"],
  rooms: [
    [1, "101", 12_500, 9500],
    [2, "201", 12_500, 10_500],
    [2, "210", 12_500, 9500],
    [3, "301", 12_500, 40_000],
  ],
  aliases: { "3": ["Great Hall"], "4": ["McConomy Auditorium"] },
  nodes: [
    at(1250, 950, 1, 1), // 0: room 101
    at(1250, 1050, 1), // 1: the corridor outside it
    at(1150, 1050, 1), // 2: the foot of the stairs
    at(1150, 1050, 2), // 3: the head of the stairs
    at(1250, 1050, 2, 2), // 4: room 201
    at(1250, 950, 2, 3), // 5: room 210
    at(1010, 1000, 1), // 6: inside Alpha's door
    at(990, 1000, 0), // 7: outside it
    at(990, 4000, 0), // 8: outside Beta's door
    at(1010, 4000, 3), // 9: inside Beta's door
    at(1250, 4000, 3, 4), // 10: room 301
    at(990, 9000, 0), // 11: at Gamma's wall
  ].flat(),
  edges: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 1, 6, 6, 7, 7, 8, 8, 9, 9, 10, 8, 11],
};

/** The made-up campus as a signed-in student gets it. */
export const INDOOR_CAMPUS: Campus = withIndoor(CAMPUS, indexIndoor(INDOOR_DATA, CAMPUS));
