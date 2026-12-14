// The inside of the buildings, for signed-in students: every room CMU Maps knows, the walking graph through the
// buildings and out of their doors, and each floor's plan. It is CMU Maps' own dataset, reshaped by
// scripts/build_campus_indoor.py into the member documents `campus/indoor` and `campus/floor/<floor>`
// (docs/src/features/campus.md), so a route found here is the one CMU Maps finds. Coordinates in the documents are
// whole ten-millionths of a degree north and east of `origin`; here everything is on the campus's plane
// (./campus.ts).
import type { Campus, Point } from "./campus.ts";

/** `campus/indoor` as the build script writes it. */
export interface IndoorData {
  /** The day of CMU Maps' dataset, YYYY-MM-DD. */
  asOf: string;
  origin: number[];
  /** Floor codes such as "GHC-4", each building's from the lowest up. A point's floor counts from 1; 0 is outdoors. */
  floors: string[];
  /** Named rooms: floor (from 1), name, then where its label goes (north, east). A point's room counts from 1. */
  rooms: [number, string, number, number][];
  /** Other names for a room, by its number: "McConomy Auditorium". */
  aliases: Record<string, string[]>;
  /** Graph points: north, east, floor, room; and again. */
  nodes: number[];
  /** Connections, each a pair of point indexes. */
  edges: number[];
}

/** `campus/floor/<floor>` as the build script writes it. */
export interface FloorData {
  floor: string;
  origin: number[];
  /** CMU Maps' room types, which each room names by index. */
  types: string[];
  /** Each room: name, type, label north and east, then its outlines (each north, east, north, east, ...). */
  rooms: (string | number | number[])[][];
}

export interface Room {
  name: string;
  /** "GHC-4". */
  floor: string;
  building: string;
  level: string;
  /** Where its label goes. */
  at: Point;
  aliases: string[];
  /** The graph points inside it. */
  nodes: number[];
}

export interface Indoor {
  asOf: string;
  /** Floor codes by a point's floor number; [0] is "" for outdoors. */
  floors: string[];
  /** x of graph point i at [2i], y at [2i + 1]. */
  points: Float64Array;
  /** Each point's floor number. */
  floorOf: Uint16Array;
  /** Point i's neighbors are `to[start[i]]` up to `to[start[i + 1]]`, `cost` meters away (a floor change counts
   *  FLOOR_METERS). */
  graph: { start: Int32Array; to: Int32Array; cost: Float32Array };
  rooms: Room[];
  /** By building code: its rooms by name in capitals, and the graph points on each of its levels. */
  buildings: Map<string, { rooms: Map<string, Room>; levels: Map<string, number[]> }>;
}

/** What a room is, as far as drawing it goes. */
export type RoomKind = "room" | "corridor" | "stairs" | "elevator" | "restroom" | "closed";

export interface PlanRoom {
  name: string;
  kind: RoomKind;
  at: Point;
  outlines: Point[][];
}

export interface FloorPlan {
  /** "GHC-4". */
  floor: string;
  building: string;
  level: string;
  rooms: PlanRoom[];
}

/**
 * Meters a change of floor counts as: 20 seconds at walking pace, close to the 25 meters CMU Maps counts. Stairs and
 * elevators are graph connections between a floor and the next, so three floors are three of these.
 */
export const FLOOR_METERS = 26;

const UNIT = 1e7;

export function buildingOf(floor: string): string {
  const dash = floor.indexOf("-");
  return dash === -1 ? floor : floor.slice(0, dash);
}

function levelOf(floor: string): string {
  const dash = floor.indexOf("-");
  return dash === -1 ? "" : floor.slice(dash + 1);
}

/** Builds the lookup tables on the campus's plane. */
export function indexIndoor(data: IndoorData, campus: Campus): Indoor {
  const [originNorth = 0, originEast = 0] = data.origin;
  const place = (north: number, east: number): Point =>
    campus.project(originNorth + north / UNIT, originEast + east / UNIT);

  const floors = ["", ...data.floors];
  const buildings: Indoor["buildings"] = new Map();
  const entry = (code: string): { rooms: Map<string, Room>; levels: Map<string, number[]> } => {
    let found = buildings.get(code);
    if (found === undefined) {
      found = { rooms: new Map(), levels: new Map() };
      buildings.set(code, found);
    }
    return found;
  };

  const rooms = data.rooms.map(([floorNumber, name, north, east], index): Room => {
    const floor = floors[floorNumber] ?? "";
    const room: Room = {
      name,
      floor,
      building: buildingOf(floor),
      level: levelOf(floor),
      at: place(north, east),
      aliases: data.aliases[String(index + 1)] ?? [],
      nodes: [],
    };
    const known = entry(room.building).rooms;
    const key = name.toUpperCase();
    // Two rooms of a building with one name (it happens across floors): the first keeps it.
    if (!known.has(key)) known.set(key, room);
    return room;
  });

  const count = data.nodes.length / 4;
  const points = new Float64Array(count * 2);
  const floorOf = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    const [x, y] = place(data.nodes[4 * i] ?? 0, data.nodes[4 * i + 1] ?? 0);
    points[2 * i] = x;
    points[2 * i + 1] = y;
    const floorNumber = data.nodes[4 * i + 2] ?? 0;
    floorOf[i] = floorNumber;
    const floor = floors[floorNumber] ?? "";
    if (floor !== "") {
      const levels = entry(buildingOf(floor)).levels;
      const level = levelOf(floor);
      const list = levels.get(level);
      if (list === undefined) levels.set(level, [i]);
      else list.push(i);
    }
    const room = rooms[(data.nodes[4 * i + 3] ?? 0) - 1];
    if (room !== undefined) room.nodes.push(i);
  }

  const pairs = data.edges.length / 2;
  const start = new Int32Array(count + 1);
  for (let i = 0; i < 2 * pairs; i++) {
    const node = data.edges[i] as number;
    start[node + 1] = (start[node + 1] as number) + 1;
  }
  for (let i = 0; i < count; i++) start[i + 1] = (start[i + 1] as number) + (start[i] as number);
  const to = new Int32Array(2 * pairs);
  const cost = new Float32Array(2 * pairs);
  const next = start.slice(0, count);
  for (let i = 0; i < pairs; i++) {
    const a = data.edges[2 * i] as number;
    const b = data.edges[2 * i + 1] as number;
    const floorA = floors[floorOf[a] as number] ?? "";
    const floorB = floors[floorOf[b] as number] ?? "";
    const stairs = floorA !== floorB && floorA !== "" && buildingOf(floorA) === buildingOf(floorB);
    const length = stairs
      ? FLOOR_METERS
      : Math.hypot(
          (points[2 * a] as number) - (points[2 * b] as number),
          (points[2 * a + 1] as number) - (points[2 * b + 1] as number),
        );
    for (const [from, target] of [
      [a, b],
      [b, a],
    ] as const) {
      const slot = next[from] as number;
      to[slot] = target;
      cost[slot] = length;
      next[from] = slot + 1;
    }
  }

  return { asOf: data.asOf, floors, points, floorOf, graph: { start, to, cost }, rooms, buildings };
}

/** Letters only, in capitals, without the vowels after the first letter: "McConomy" is MCCNMY. */
function skeleton(text: string): string {
  const letters = text.toUpperCase().replaceAll(/[^A-Z]/gu, "");
  return letters.slice(0, 1) + letters.slice(1).replaceAll(/[AEIOU]/gu, "");
}

function initials(text: string): string {
  return text
    .split(/[^A-Za-z0-9]+/u)
    .map((word) => word.slice(0, 1).toUpperCase())
    .join("");
}

/**
 * The room a schedule names in a building. Mostly that is its number ("4401"). The Schedule of Classes shortens a
 * named room to six letters and the registrar writes its first word, so a room is also found by one of CMU Maps'
 * names for it: the name itself, its start, its consonants ("MCCNMY" for McConomy Auditorium) or its initials ("ACH"
 * for Alumni Concert Hall). A shortening that fits two rooms finds neither.
 */
export function findRoom(indoor: Indoor, building: string, room: string): Room | null {
  const known = indoor.buildings.get(building);
  const text = room.trim().toUpperCase();
  if (known === undefined || text === "") return null;
  const exact = known.rooms.get(text) ?? known.rooms.get(text.replaceAll(/\s+/gu, ""));
  if (exact !== undefined) return exact;
  if (text.length < 3) return null;
  const tests: ((alias: string) => boolean)[] = [
    (alias) => alias.toUpperCase() === text,
    (alias) => text.length > 3 && alias.toUpperCase().startsWith(text),
    (alias) => skeleton(alias.split(/\s+/u)[0] ?? "") === text || skeleton(alias) === text,
    (alias) => initials(alias) === text,
  ];
  for (const test of tests) {
    const matches = [...known.rooms.values()].filter((r) => r.aliases.some((alias) => test(alias)));
    if (matches.length === 1) return matches[0] ?? null;
    if (matches.length > 1) return null;
  }
  return null;
}

function kindOf(type: string): RoomKind {
  const name = type.toLowerCase();
  if (name === "corridor" || name === "ramp" || name === "vestibule") return "corridor";
  if (name === "stairs") return "stairs";
  if (name === "elevator") return "elevator";
  if (name === "restroom") return "restroom";
  if (name === "inaccessible" || name === "operational" || name === "storage") return "closed";
  return "room";
}

/** A floor's plan on the campus's plane. */
export function indexFloor(data: FloorData, campus: Campus): FloorPlan {
  const [originNorth = 0, originEast = 0] = data.origin;
  const place = (north: number, east: number): Point =>
    campus.project(originNorth + north / UNIT, originEast + east / UNIT);
  const rooms: PlanRoom[] = [];
  for (const [name, type, north, east, ...rings] of data.rooms) {
    if (typeof name !== "string" || typeof type !== "number") continue;
    if (typeof north !== "number" || typeof east !== "number") continue;
    const outlines = rings.map((ring) => {
      const corners: Point[] = [];
      if (Array.isArray(ring)) {
        for (let i = 0; i + 1 < ring.length; i += 2)
          corners.push(place(ring[i] ?? 0, ring[i + 1] ?? 0));
      }
      return corners;
    });
    rooms.push({ name, kind: kindOf(data.types[type] ?? ""), at: place(north, east), outlines });
  }
  return { floor: data.floor, building: buildingOf(data.floor), level: levelOf(data.floor), rooms };
}
