// The shortest walk between two buildings along the campus's paths. A walk starts and ends at each building's label
// point (the middle of the building, near enough) and leaves and enters where a path comes up to the building: the
// path data has few doors marked, and floor plans aren't public, so "where a path meets the wall" stands in for a
// door and the straight line from there to the middle stands in for the way through the building.
import { distance, distanceToBuilding, type Building, type Campus, type Point } from "./campus.ts";

export interface Walk {
  /** Length in meters, steps counted longer than level ground. */
  meters: number;
  /** The line to draw, from one building's middle to the other's. */
  points: Point[];
  /** A straight-line guess: one of the buildings is beyond the paths the campus data covers. */
  rough: boolean;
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

/** Dijkstra from a building's doors over the whole path graph: campus is small, so one pass serves every target. */
function treeFrom(campus: Campus, building: Building): Tree {
  const cache = cacheOf(campus);
  const known = cache.trees.get(building.code);
  if (known !== undefined) return known;
  const { start, to, cost: length } = campus.graph;
  const count = campus.points.length / 2;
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

  for (const door of doorsOf(campus, building)) {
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
  const tree = { cost, previous };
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
