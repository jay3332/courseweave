// The campus as the site knows it: buildings and the walkable paths between them, from campus.json
// (scripts/build_campus.py; docs/src/features/campus.md). Buildings come from CMU Maps and CMU's public building
// layer, paths from OpenStreetMap. Everything here is in meters on a flat plane, x east and y south (as a screen
// draws), which is accurate to well under a meter across campus. Signed-in students also get the rooms and the ways
// through the buildings (./indoor.ts), which ride along as `indoor`.
import type { Indoor } from "./indoor.ts";

/** campus.json as the build script writes it. Coordinates are millionths of a degree north and east of `origin`. */
export interface CampusData {
  /** The day of the OpenStreetMap data, YYYY-MM-DD. */
  asOf: string;
  origin: number[];
  /** South, west, north, east of the area the paths cover, in degrees. */
  box: number[];
  /** Schedule of Classes building codes spelled another way here, such as ANS for AN. */
  aliases: Record<string, string>;
  buildings: BuildingData[];
  /** Path points: north, east, north, east, ... */
  nodes: number[];
  /** Each way is its kind, then the indexes of its points in order. */
  ways: number[][];
}

export interface BuildingData {
  code: string;
  name: string;
  /** Where its label goes: north, east. */
  at: number[];
  /** Outlines, each north, east, north, east, ... */
  shape: number[][];
  /** Floor names from the lowest up, when CMU Maps has its floors. */
  floors?: string[];
  /** The floor CMU Maps shows first: the entrance level, near enough. */
  entry?: string;
  /** From CMU's building layer, not CMU Maps. */
  extra?: boolean;
}

export type Point = readonly [x: number, y: number];
/** Left, top, right, bottom. */
export type Box = readonly [number, number, number, number];

export const WAY = { path: 0, steps: 1, street: 2, service: 3, noWalk: 4 } as const;
export type WayKind = (typeof WAY)[keyof typeof WAY];

export interface Building {
  code: string;
  name: string;
  /** Its label point, which stands in for the middle of the building. */
  at: Point;
  latitude: number;
  longitude: number;
  outlines: Point[][];
  box: Box;
  /** From the lowest up; empty when unknown. */
  floors: string[];
  entry: string | null;
  /** Whether CMU Maps has a page for it. */
  onMaps: boolean;
}

export interface Way {
  kind: WayKind;
  /** Indexes into the campus's points. */
  points: number[];
}

export interface Campus {
  asOf: string;
  buildings: Building[];
  /** x of path point i at [2i], y at [2i + 1]. */
  points: Float64Array;
  ways: Way[];
  /** The paths as a graph: point i's neighbors are `to[start[i]]` up to `to[start[i + 1]]`, `cost` meters away. */
  graph: { start: Int32Array; to: Int32Array; cost: Float32Array };
  /** The area the paths cover. */
  bounds: Box;
  byCode: Map<string, Building>;
  /** Where a latitude and longitude fall on the plane. */
  project: (latitude: number, longitude: number) => Point;
  /** Rooms and the ways through buildings, when the student may see them (withIndoor). */
  indoor?: Indoor;
}

const METERS_NORTH = 0.111_32;
/** Steps are slower than level ground, so a route counts them as this much longer. */
const STEPS_FACTOR = 1.5;

export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function inside(point: Point, ring: readonly Point[]): boolean {
  const [x, y] = point;
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i] as Point;
    const b = ring[j] as Point;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
      within = !within;
  }
  return within;
}

function toSegment(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

/** How far a point is from a building's outline: 0 inside it. */
export function distanceToBuilding(point: Point, building: Building): number {
  let best = Infinity;
  for (const ring of building.outlines) {
    if (inside(point, ring)) return 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      best = Math.min(best, toSegment(point, ring[i] as Point, ring[j] as Point));
    }
  }
  return best;
}

/** Builds the lookup tables. Takes a few milliseconds, so keep the result (loadCampus does). */
export function indexCampus(data: CampusData): Campus {
  const [originNorth = 0, originEast = 0] = data.origin;
  const [south = 0, , north = 0] = data.box;
  const metersEast = METERS_NORTH * Math.cos((((south + north) / 2) * Math.PI) / 180);
  const place = (microNorth: number, microEast: number): Point => [
    microEast * metersEast,
    -microNorth * METERS_NORTH,
  ];
  const project = (latitude: number, longitude: number): Point =>
    place((latitude - originNorth) * 1e6, (longitude - originEast) * 1e6);

  const buildings = data.buildings.map((b): Building => {
    const outlines = b.shape.map((ring) => {
      const points: Point[] = [];
      for (let i = 0; i + 1 < ring.length; i += 2)
        points.push(place(ring[i] ?? 0, ring[i + 1] ?? 0));
      return points;
    });
    const at = place(b.at[0] ?? 0, b.at[1] ?? 0);
    const all = [at, ...outlines.flat()];
    return {
      code: b.code,
      name: b.name,
      at,
      latitude: originNorth + (b.at[0] ?? 0) / 1e6,
      longitude: originEast + (b.at[1] ?? 0) / 1e6,
      outlines,
      box: [
        Math.min(...all.map((p) => p[0])),
        Math.min(...all.map((p) => p[1])),
        Math.max(...all.map((p) => p[0])),
        Math.max(...all.map((p) => p[1])),
      ],
      floors: b.floors ?? [],
      entry: b.entry ?? null,
      onMaps: b.extra !== true,
    };
  });

  const count = data.nodes.length / 2;
  const points = new Float64Array(count * 2);
  let bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const [x, y] = place(data.nodes[2 * i] ?? 0, data.nodes[2 * i + 1] ?? 0);
    points[2 * i] = x;
    points[2 * i + 1] = y;
    bounds = [
      Math.min(bounds[0], x),
      Math.min(bounds[1], y),
      Math.max(bounds[2], x),
      Math.max(bounds[3], y),
    ];
  }

  const ways = data.ways.map(
    ([kind, ...list]): Way => ({ kind: (kind ?? WAY.path) as WayKind, points: list }),
  );
  const edges: [number, number, number][] = [];
  for (const way of ways) {
    if (way.kind === WAY.noWalk) continue;
    for (let i = 0; i + 1 < way.points.length; i++) {
      const a = way.points[i] as number;
      const b = way.points[i + 1] as number;
      const length = Math.hypot(
        (points[2 * a] as number) - (points[2 * b] as number),
        (points[2 * a + 1] as number) - (points[2 * b + 1] as number),
      );
      const cost = way.kind === WAY.steps ? length * STEPS_FACTOR : length;
      edges.push([a, b, cost], [b, a, cost]);
    }
  }
  const start = new Int32Array(count + 1);
  for (const [from] of edges) start[from + 1] = (start[from + 1] as number) + 1;
  for (let i = 0; i < count; i++) start[i + 1] = (start[i + 1] as number) + (start[i] as number);
  const to = new Int32Array(edges.length);
  const cost = new Float32Array(edges.length);
  const next = start.slice(0, count);
  for (const [from, target, length] of edges) {
    const slot = next[from] as number;
    to[slot] = target;
    cost[slot] = length;
    next[from] = slot + 1;
  }

  const byCode = new Map(buildings.map((b) => [b.code, b]));
  for (const [alias, code] of Object.entries(data.aliases)) {
    const building = byCode.get(code);
    if (building !== undefined && !byCode.has(alias)) byCode.set(alias, building);
  }
  return {
    asOf: data.asOf,
    buildings,
    points,
    ways,
    graph: { start, to, cost },
    bounds,
    byCode,
    project,
  };
}

/** The same campus with the rooms and indoor ways added: what a signed-in student's walks are worked out on. */
export function withIndoor(campus: Campus, indoor: Indoor): Campus {
  return { ...campus, indoor };
}

/** The building a Schedule of Classes code names, or undefined. */
export function findBuilding(campus: Campus, code: string): Building | undefined {
  return campus.byCode.get(code.trim().toUpperCase());
}

let loading: Promise<Campus> | null = null;

/**
 * The campus, fetched once (it is its own chunk of the build, loaded when something first asks for it). The import
 * has no `with { type: "json" }`: the bundler serves JSON as a script, and a browser asked for a JSON module refuses
 * that. Tests import campus.json themselves and call indexCampus.
 */
export function loadCampus(): Promise<Campus> {
  loading ??= import("./campus.json").then(
    (module) => indexCampus(module.default as CampusData),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
