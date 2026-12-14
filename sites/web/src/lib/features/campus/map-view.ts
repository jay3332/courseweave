// The campus map's view: which part of the campus (in meters, core/campus) the map's box shows, and at what scale.
// CampusMap.svelte pans and zooms by replacing the view; these are the sums.
import type { Box, Point } from "../../core/campus/campus.ts";

export interface View {
  /** Pixels a meter. */
  scale: number;
  /** The campus point at the box's top left corner. */
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 0.15;
/** Close enough to read a small office's number on its floor plan. */
export const MAX_SCALE = 10;
/** A fitted view never shows less than this many meters across, so one building isn't blown up to fill the map. */
export const MIN_SPAN = 250;

export function clampScale(scale: number, min = MIN_SCALE, max = MAX_SCALE): number {
  return Math.min(max, Math.max(min, scale));
}

/** Where a campus point is in the box, in pixels. */
export function toScreen(view: View, point: Point): Point {
  return [(point[0] - view.x) * view.scale, (point[1] - view.y) * view.scale];
}

/** The campus point under a pixel of the box. */
export function toCampus(view: View, pixel: Point): Point {
  return [view.x + pixel[0] / view.scale, view.y + pixel[1] / view.scale];
}

/** The campus point at the middle of the box. */
export function centerOf(view: View, size: Size): Point {
  return toCampus(view, [size.width / 2, size.height / 2]);
}

/** The view at `scale` with `center` in the middle of the box. */
export function centeredOn(center: Point, scale: number, size: Size): View {
  return { scale, x: center[0] - size.width / 2 / scale, y: center[1] - size.height / 2 / scale };
}

/** The smallest box around the points, or null for none. */
export function boxAround(points: Iterable<Point>): Box | null {
  let box: [number, number, number, number] | null = null;
  for (const [x, y] of points) {
    box =
      box === null
        ? [x, y, x, y]
        : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  }
  return box;
}

export function union(a: Box | null, b: Box | null): Box | null {
  if (a === null) return b;
  if (b === null) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function contains(box: Box, point: Point, margin = 0): boolean {
  return (
    point[0] >= box[0] - margin &&
    point[0] <= box[2] + margin &&
    point[1] >= box[1] - margin &&
    point[1] <= box[3] + margin
  );
}

/**
 * The view that shows all of `box`, centered, with `padding` pixels clear on every side. A small box is shown with
 * `minSpan` meters across rather than magnified, never closer than `maxScale`, and the scale stays within the zoom
 * limits.
 */
export function fitBox(
  box: Box,
  size: Size,
  {
    padding = 40,
    minSpan = MIN_SPAN,
    maxScale = MAX_SCALE,
  }: { padding?: number; minSpan?: number; maxScale?: number } = {},
): View {
  const center: Point = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const room = {
    width: Math.max(1, size.width - 2 * padding),
    height: Math.max(1, size.height - 2 * padding),
  };
  const across = Math.max(box[2] - box[0], 1);
  const down = Math.max(box[3] - box[1], 1);
  const fit = Math.min(room.width / across, room.height / down);
  const widest = minSpan > 0 ? Math.min(room.width, room.height) / minSpan : Infinity;
  return centeredOn(center, clampScale(Math.min(fit, widest, maxScale)), size);
}

/** The view at `scale` (within the limits) that keeps the campus point under `pixel` where it is. */
export function zoomAbout(view: View, pixel: Point, scale: number): View {
  const next = clampScale(scale);
  const [x, y] = toCampus(view, pixel);
  return { scale: next, x: x - pixel[0] / next, y: y - pixel[1] / next };
}

/** The view moved so what was under a pixel is `dx`, `dy` pixels further right and down. */
export function panBy(view: View, dx: number, dy: number): View {
  return { scale: view.scale, x: view.x - dx / view.scale, y: view.y - dy / view.scale };
}

/** The view moved the least that keeps the middle of the box inside `bounds`, so the campus can't be dragged away. */
export function keepInside(view: View, size: Size, bounds: Box): View {
  const [cx, cy] = centerOf(view, size);
  const x = Math.min(bounds[2], Math.max(bounds[0], cx));
  const y = Math.min(bounds[3], Math.max(bounds[1], cy));
  return x === cx && y === cy ? view : centeredOn([x, y], view.scale, size);
}

/**
 * The view `t` of the way (0 to 1) from `from` to `to`: the scale changes by equal ratios and the middle of the box
 * moves in a straight line, which is how a zoom looks even.
 */
export function between(from: View, to: View, t: number, size: Size): View {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const a = centerOf(from, size);
  const b = centerOf(to, size);
  const scale = from.scale * (to.scale / from.scale) ** t;
  return centeredOn([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], scale, size);
}

export interface LabelBox {
  /** Its middle, in pixels at the view's scale (campus meters times the scale). */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Do two boxes come within `gap` pixels of each other? */
export function overlaps(a: LabelBox, b: LabelBox, gap = 0): boolean {
  return (
    Math.abs(a.x - b.x) * 2 < a.width + b.width + 2 * gap &&
    Math.abs(a.y - b.y) * 2 < a.height + b.height + 2 * gap
  );
}

/**
 * Which labels to draw so none sits on another: each candidate in turn (most important first) is kept when it clears
 * everything kept before it and everything in `taken`. Candidates marked `always` are kept regardless.
 */
export function placeLabels<T extends LabelBox & { always?: boolean }>(
  candidates: readonly T[],
  taken: readonly LabelBox[] = [],
  gap = 3,
): T[] {
  const kept: T[] = [];
  const busy: LabelBox[] = [...taken];
  for (const label of candidates) {
    if (label.always !== true && busy.some((other) => overlaps(label, other, gap))) continue;
    kept.push(label);
    busy.push(label);
  }
  return kept;
}

export interface Cluster<T> {
  /** The middle of its members' own places, in pixels at the view's scale. */
  x: number;
  y: number;
  members: T[];
}

/**
 * Groups markers that would sit on each other: each joins the first group whose block (its members side by side,
 * `pitch` pixels each, in rows of `row`) it would touch, else starts one. Markers apart stay where they are; a group
 * is laid out as a block around the middle of its members.
 */
export function clusterNear<T>(
  items: readonly { item: T; x: number; y: number }[],
  pitch: number,
  row = 4,
): Cluster<T>[] {
  const clusters: (Cluster<T> & { sumX: number; sumY: number })[] = [];
  for (const { item, x, y } of items) {
    const near = clusters.find((cluster) => {
      const count = cluster.members.length;
      const across = (Math.min(count, row) * pitch) / 2;
      const down = (Math.ceil(count / row) * pitch) / 2;
      return (
        Math.abs(cluster.x - x) < across + pitch / 2 && Math.abs(cluster.y - y) < down + pitch / 2
      );
    });
    if (near === undefined) clusters.push({ x, y, members: [item], sumX: x, sumY: y });
    else {
      near.members.push(item);
      near.sumX += x;
      near.sumY += y;
      near.x = near.sumX / near.members.length;
      near.y = near.sumY / near.members.length;
    }
  }
  return clusters.map(({ x, y, members }) => ({ x, y, members }));
}

/** The building a floor code names: "GHC" for "GHC-4". */
function buildingPart(floor: string): string {
  const dash = floor.indexOf("-");
  return dash === -1 ? floor : floor.slice(0, dash);
}

/** The level a floor code names: "4" for "GHC-4". */
export function levelOf(floor: string): string {
  const dash = floor.indexOf("-");
  return dash === -1 ? "" : floor.slice(dash + 1);
}

/** A stretch of a route on one floor (or outdoors, `level` null): its points are `from` to `to`, both counted. */
export interface Run {
  level: string | null;
  from: number;
  to: number;
}

/**
 * A route's points in runs of one floor each, from the floor each point is on. A run ends on the next run's first
 * point, so the line doesn't break where the floor changes.
 */
export function runsOf(levels: readonly (string | null)[]): Run[] {
  const runs: Run[] = [];
  for (const [i, level] of levels.entries()) {
    const last = runs.at(-1);
    if (last !== undefined && last.level === level) last.to = i;
    else {
      if (last !== undefined) last.to = i;
      runs.push({ level, from: i, to: i });
    }
  }
  return runs;
}

/** A place where a route goes up or down inside a building. */
export interface FloorChange {
  at: Point;
  building: string;
  /** The levels it leaves and arrives at: "5", "7". */
  from: string;
  to: string;
}

/**
 * Where a route changes floor inside a building. Climbing several floors of one stairwell is one change (each
 * further change within `near` meters of the last joins it), from the first floor to the last.
 */
export function floorChanges(
  points: readonly Point[],
  levels: readonly (string | null)[],
  near = 6,
): FloorChange[] {
  const changes: FloorChange[] = [];
  for (let i = 0; i + 1 < levels.length && i + 1 < points.length; i++) {
    const a = levels[i];
    const b = levels[i + 1];
    if (a === null || b === null || a === undefined || b === undefined || a === b) continue;
    if (buildingPart(a) !== buildingPart(b)) continue;
    const at = points[i + 1] as Point;
    const last = changes.at(-1);
    const joins =
      last !== undefined &&
      last.building === buildingPart(a) &&
      last.to === levelOf(a) &&
      Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) <= near;
    if (joins) last.to = levelOf(b);
    else changes.push({ at, building: buildingPart(a), from: levelOf(a), to: levelOf(b) });
  }
  return changes;
}
