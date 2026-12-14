// The shortest walk between two places. Two ways, by what the student may see:
//
// walkBetween, for everyone: between two buildings along the campus's outdoor paths. A walk starts and ends at each
// building's label point (the middle of the building, near enough) and leaves and enters where a path comes up to
// the building: the path data has few doors marked, so "where a path meets the wall" stands in for a door and the
// straight line from there to the middle stands in for the way through the building.
//
// walkIndoors, for signed-in students: from room to room on CMU Maps' graph (./indoor.ts), along the corridors, up
// and down the stairs, through the buildings in between and out of real doors.
import { distance, distanceToBuilding, type Building, type Campus, type Point } from "./campus.ts";
import { buildingOf, FLOOR_METERS, type Indoor } from "./indoor.ts";
import { floorsFromEntrance, type BuildingPlace } from "./places.ts";

export interface Walk {
  /** Length in meters, steps counted longer than level ground and each change of floor as FLOOR_METERS. */
  meters: number;
  /** The line to draw, from one end to the other. */
  points: Point[];
  /** A straight-line guess: one of the buildings is beyond the paths the campus data covers. */
  rough: boolean;
  /** For a route through buildings: the floor each point is on ("GHC-4"), null outdoors. */
  levels?: (string | null)[];
  /** The buildings such a route passes through on the way, in order. */
  via?: string[];
  /** Such a route never goes outdoors. */
  indoors?: boolean;
}

/** A path point this close to a building's outline is a way in. */
const DOOR_REACH = 6;
/** A building no path touches is entered from the nearest path points, if any are this close. */
const NEAR_REACH = 150;
/** A walk follows streets and paths: about this much longer than the straight line, when the line is all there is. */
const DETOUR = 1.3;

interface Door {
  node: number;
  /** Meters between the path point and the building's middle. */
  inside: number;
}

interface Tree {
  cost: Float64Array;
  previous: Int32Array;
}

interface Cache {
  doors: Map<string, Door[]>;
  trees: Map<string, Tree>;
}

const caches = new WeakMap<Campus, Cache>();

function cacheOf(campus: Campus): Cache {
  let cache = caches.get(campus);
  if (cache === undefined) {
    cache = { doors: new Map(), trees: new Map() };
    caches.set(campus, cache);
  }
  return cache;
}

function nodePoint(campus: Campus, node: number): Point {
  return [campus.points[2 * node] as number, campus.points[2 * node + 1] as number];
}

/** The path points a building is entered and left by. Empty for a building far from every path. */
function doorsOf(campus: Campus, building: Building): Door[] {
  const cache = cacheOf(campus);
  const known = cache.doors.get(building.code);
  if (known !== undefined) return known;
  const [left, top, right, bottom] = building.box;
  const doors: Door[] = [];
  const nearest: { node: number; away: number }[] = [];
  for (let node = 0; node < campus.points.length / 2; node++) {
    // A point no way walks through has no neighbors: it belongs to a street that is only drawn.
    if (campus.graph.start[node] === campus.graph.start[node + 1]) continue;
    const point = nodePoint(campus, node);
    const outside =
      point[0] < left - NEAR_REACH ||
      point[0] > right + NEAR_REACH ||
      point[1] < top - NEAR_REACH ||
      point[1] > bottom + NEAR_REACH;
    if (outside) continue;
    const away = distanceToBuilding(point, building);
    if (away <= DOOR_REACH) doors.push({ node, inside: distance(point, building.at) });
    else if (away <= NEAR_REACH) nearest.push({ node, away });
  }
  if (doors.length === 0) {
    nearest.sort((a, b) => a.away - b.away);
    for (const { node } of nearest.slice(0, 2)) {
      doors.push({ node, inside: distance(nodePoint(campus, node), building.at) });
    }
  }
  cache.doors.set(building.code, doors);
  return doors;
}

interface Graph {
  start: Int32Array;
  to: Int32Array;
  cost: Float32Array;
}

/** Dijkstra from several starting points, each with a head start to pay, over a whole graph. */
function shortestTree(graph: Graph, count: number, sources: readonly Door[]): Tree {
  const { start, to, cost: length } = graph;
  const cost = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count).fill(-1);
  // A binary heap of [cost, node] pairs, flattened.
  const heap: number[] = [];
  const push = (value: number, node: number): void => {
    let i = heap.length;
    heap.push(value, node);
    while (i > 0) {
      const parent = ((i / 2 - 1) >> 1) * 2;
      if ((heap[parent] as number) <= value) break;
      heap[i] = heap[parent] as number;
      heap[i + 1] = heap[parent + 1] as number;
      i = parent;
    }
    heap[i] = value;
    heap[i + 1] = node;
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [heap[0] as number, heap[1] as number];
    const node = heap.pop() as number;
    const value = heap.pop() as number;
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 2;
        if (child >= heap.length) break;
        if (child + 2 < heap.length && (heap[child + 2] as number) < (heap[child] as number))
          child += 2;
        if ((heap[child] as number) >= value) break;
        heap[i] = heap[child] as number;
        heap[i + 1] = heap[child + 1] as number;
        i = child;
      }
      heap[i] = value;
      heap[i + 1] = node;
    }
    return top;
  };

  for (const door of sources) {
    if (door.inside < (cost[door.node] as number)) {
      cost[door.node] = door.inside;
      push(door.inside, door.node);
    }
  }
  while (heap.length > 0) {
    const [value, node] = pop();
    if (value > (cost[node] as number)) continue;
    for (let edge = start[node] as number; edge < (start[node + 1] as number); edge++) {
      const target = to[edge] as number;
      const next = value + (length[edge] as number);
      if (next < (cost[target] as number)) {
        cost[target] = next;
        previous[target] = node;
        push(next, target);
      }
    }
  }
  return { cost, previous };
}

/** From a building's doors over the whole path graph: campus is small, so one pass serves every target. */
function treeFrom(campus: Campus, building: Building): Tree {
  const cache = cacheOf(campus);
  const known = cache.trees.get(building.code);
  if (known !== undefined) return known;
  const tree = shortestTree(campus.graph, campus.points.length / 2, doorsOf(campus, building));
  cache.trees.set(building.code, tree);
  return tree;
}

/** The shortest walk from one building to another. The same building is no walk at all. */
export function walkBetween(campus: Campus, from: Building, to: Building): Walk {
  if (from.code === to.code) return { meters: 0, points: [], rough: false };
  const tree = treeFrom(campus, from);
  let best = Infinity;
  let last = -1;
  for (const door of doorsOf(campus, to)) {
    const total = (tree.cost[door.node] as number) + door.inside;
    if (total < best) {
      best = total;
      last = door.node;
    }
  }
  if (last === -1 || !Number.isFinite(best)) {
    return { meters: distance(from.at, to.at) * DETOUR, points: [from.at, to.at], rough: true };
  }
  const points: Point[] = [to.at];
  for (let node = last; node !== -1; node = tree.previous[node] as number)
    points.push(nodePoint(campus, node));
  points.push(from.at);
  points.reverse();
  return { meters: best, points, rough: false };
}

/** Meters for the corridors between a room CMU Maps doesn't have and the nearest point of its floor or its door. */
const INSIDE_METERS = 52;
/** An elevator makes more floors than this no slower. */
const MAX_FLOORS = 4;

interface End {
  /** Names the starting points, so routes from the same place share one pass over the graph. */
  key: string;
  doors: Door[];
  /** The building's middle, drawn as the route's end when the route itself stops at an outside door. */
  at: Point | null;
}

interface IndoorCache {
  trees: Map<string, Tree>;
  outside: Map<string, Door[]>;
}

const indoorCaches = new WeakMap<Indoor, IndoorCache>();

function indoorPoint(indoor: Indoor, node: number): Point {
  return [indoor.points[2 * node] as number, indoor.points[2 * node + 1] as number];
}

/** The outdoor points of CMU Maps' graph that come up to a building it has no floors for. */
function outsideDoors(indoor: Indoor, cache: IndoorCache, building: Building): Door[] {
  const known = cache.outside.get(building.code);
  if (known !== undefined) return known;
  const [left, top, right, bottom] = building.box;
  const doors: Door[] = [];
  const nearest: { node: number; away: number }[] = [];
  for (let node = 0; node < indoor.floorOf.length; node++) {
    if (indoor.floorOf[node] !== 0) continue;
    const point = indoorPoint(indoor, node);
    const outside =
      point[0] < left - NEAR_REACH ||
      point[0] > right + NEAR_REACH ||
      point[1] < top - NEAR_REACH ||
      point[1] > bottom + NEAR_REACH;
    if (outside) continue;
    const away = distanceToBuilding(point, building);
    if (away <= DOOR_REACH) doors.push({ node, inside: distance(point, building.at) });
    else if (away <= NEAR_REACH) nearest.push({ node, away });
  }
  if (doors.length === 0) {
    nearest.sort((a, b) => a.away - b.away);
    for (const { node } of nearest.slice(0, 2)) {
      doors.push({ node, inside: distance(indoorPoint(indoor, node), building.at) });
    }
  }
  cache.outside.set(building.code, doors);
  return doors;
}

/**
 * Where a route to or from a place starts on the graph: the room's own points; or, for a room CMU Maps doesn't have,
 * every point of its floor (the entrance level when the floor isn't known) with the corridors allowed for; or, for a
 * building CMU Maps has no floors for, the outdoor points at its walls with the way in and the stairs allowed for.
 */
function endOf(indoor: Indoor, cache: IndoorCache, place: BuildingPlace): End {
  const { building } = place;
  if (place.spot !== undefined && place.spot.nodes.length > 0) {
    return {
      key: `room:${place.spot.floor}:${place.spot.name}`,
      doors: place.spot.nodes.map((node) => ({ node, inside: 0 })),
      at: null,
    };
  }
  const levels = indoor.buildings.get(building.code)?.levels;
  if (levels !== undefined && levels.size > 0) {
    const level = [place.floor, building.entry].find((l) => l !== null && levels.has(l)) ?? null;
    const nodes = level === null ? [...levels.values()].flat() : (levels.get(level) ?? []);
    return {
      key: `level:${building.code}:${level ?? "*"}`,
      doors: nodes.map((node) => ({ node, inside: INSIDE_METERS })),
      at: null,
    };
  }
  const stairs = Math.min(floorsFromEntrance(place), MAX_FLOORS) * FLOOR_METERS;
  return {
    key: `outside:${building.code}:${stairs}`,
    doors: outsideDoors(indoor, cache, building).map((door) => ({
      node: door.node,
      inside: door.inside + INSIDE_METERS + stairs,
    })),
    at: building.at,
  };
}

/**
 * The shortest walk from one place to another through the buildings, or null when the campus has no indoor data or
 * its graph doesn't join the two (the outdoor estimate is the fallback then).
 */
export function walkIndoors(campus: Campus, from: BuildingPlace, to: BuildingPlace): Walk | null {
  const { indoor } = campus;
  if (indoor === undefined) return null;
  let cache = indoorCaches.get(indoor);
  if (cache === undefined) {
    cache = { trees: new Map(), outside: new Map() };
    indoorCaches.set(indoor, cache);
  }
  const origin = endOf(indoor, cache, from);
  const goal = endOf(indoor, cache, to);
  if (origin.doors.length === 0 || goal.doors.length === 0) return null;
  let tree = cache.trees.get(origin.key);
  if (tree === undefined) {
    tree = shortestTree(indoor.graph, indoor.floorOf.length, origin.doors);
    cache.trees.set(origin.key, tree);
  }
  let best = Infinity;
  let last = -1;
  for (const door of goal.doors) {
    const total = (tree.cost[door.node] as number) + door.inside;
    if (total < best) {
      best = total;
      last = door.node;
    }
  }
  if (last === -1 || !Number.isFinite(best)) return null;

  const points: Point[] = [];
  const levels: (string | null)[] = [];
  if (goal.at !== null) {
    points.push(goal.at);
    levels.push(null);
  }
  for (let node = last; node !== -1; node = tree.previous[node] as number) {
    points.push(indoorPoint(indoor, node));
    levels.push(indoor.floors[indoor.floorOf[node] as number] || null);
  }
  if (origin.at !== null) {
    points.push(origin.at);
    levels.push(null);
  }
  points.reverse();
  levels.reverse();
  const via: string[] = [];
  for (const level of levels) {
    const code = level === null ? null : buildingOf(level);
    if (code === null || code === from.building.code || code === to.building.code) continue;
    if (via.at(-1) !== code) via.push(code);
  }
  return {
    meters: best,
    points,
    rough: false,
    levels,
    via,
    indoors: levels.every((l) => l !== null),
  };
}
