/* oxlint-disable typescript/no-floating-promises -- node:test awaits describe and it itself */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import {
  between,
  boxAround,
  centerOf,
  clampScale,
  clusterNear,
  contains,
  fitBox,
  floorChanges,
  keepInside,
  levelOf,
  MAX_SCALE,
  MIN_SCALE,
  overlaps,
  panBy,
  placeLabels,
  runsOf,
  toCampus,
  toScreen,
  union,
  zoomAbout,
} from "./map-view.ts";

const size = { width: 800, height: 600 };

describe("map view", () => {
  it("fits a box in the middle of the map with padding", () => {
    // 1000 m by 500 m into 800 by 600 less 50 a side: the width decides, 0.7 px a meter.
    const view = fitBox([1000, -2000, 2000, -1500], size, { padding: 50 });
    expect(view.scale).toBeCloseTo(0.7);
    expect(centerOf(view, size)[0]).toBeCloseTo(1500);
    expect(centerOf(view, size)[1]).toBeCloseTo(-1750);
    expect(toScreen(view, [1000, -1750])[0]).toBeCloseTo(50);
    expect(toScreen(view, [2000, -1750])[0]).toBeCloseTo(750);
  });

  it("shows a small box with some campus around it instead of magnifying it", () => {
    // One building 40 m across: 250 m show across the shorter side (600 - 80 px), not 40.
    const view = fitBox([1500, -1800, 1540, -1760], size, { padding: 40 });
    expect(view.scale).toBeCloseTo(520 / 250);
    expect(centerOf(view, size)[0]).toBeCloseTo(1520);
    // A point is fitted the same way.
    expect(fitBox([5, 5, 5, 5], size).scale).toBeCloseTo(520 / 250);
  });

  it("keeps the scale within the zoom limits", () => {
    expect(clampScale(100)).toBe(MAX_SCALE);
    expect(clampScale(0)).toBe(MIN_SCALE);
    // 100 km of box can't be shown: the scale stops at the smallest.
    expect(fitBox([0, 0, 100_000, 100_000], size).scale).toBe(MIN_SCALE);
    expect(fitBox([0, 0, 10, 10], size, { minSpan: 1 }).scale).toBe(MAX_SCALE);
  });

  it("zooms about a pixel: what is under the pointer stays under it", () => {
    const view = { scale: 0.5, x: 1000, y: -2000 };
    const pixel = [200, 450] as const;
    const before = toCampus(view, pixel);
    const zoomed = zoomAbout(view, pixel, 2);
    expect(zoomed.scale).toBe(2);
    expect(toCampus(zoomed, pixel)[0]).toBeCloseTo(before[0]);
    expect(toCampus(zoomed, pixel)[1]).toBeCloseTo(before[1]);
    // Past the limit the scale stops there, still about the same point.
    const most = zoomAbout(view, pixel, 50);
    expect(most.scale).toBe(MAX_SCALE);
    expect(toCampus(most, pixel)[0]).toBeCloseTo(before[0]);
  });

  it("pans by pixels", () => {
    const view = { scale: 2, x: 100, y: 100 };
    // Dragging 40 px right shows what was 20 m to the left.
    expect(panBy(view, 40, -10)).toEqual({ scale: 2, x: 80, y: 105 });
    expect(toScreen(panBy(view, 40, -10), [100, 100])).toEqual([40, -10]);
  });

  it("stops a drag that would take the campus out of view", () => {
    const bounds = [1000, -2500, 3000, -1000] as const;
    const inside = { scale: 1, x: 1500, y: -2000 };
    expect(keepInside(inside, size, bounds)).toBe(inside);
    // Far to the east: the middle of the map comes back to the campus's edge, at the same scale.
    const kept = keepInside({ scale: 1, x: 9000, y: -2000 }, size, bounds);
    expect(kept.scale).toBe(1);
    expect(centerOf(kept, size)[0]).toBeCloseTo(3000);
    expect(centerOf(kept, size)[1]).toBeCloseTo(-1700);
  });

  it("moves between two views evenly", () => {
    const from = { scale: 0.5, x: 0, y: 0 };
    const to = { scale: 2, x: 1000, y: 500 };
    expect(between(from, to, 0, size)).toBe(from);
    expect(between(from, to, 1, size)).toBe(to);
    const half = between(from, to, 0.5, size);
    // Halfway between 0.5 and 2 by ratio is 1.
    expect(half.scale).toBeCloseTo(1);
    const a = centerOf(from, size);
    const b = centerOf(to, size);
    expect(centerOf(half, size)[0]).toBeCloseTo((a[0] + b[0]) / 2);
    expect(centerOf(half, size)[1]).toBeCloseTo((a[1] + b[1]) / 2);
  });

  it("measures boxes", () => {
    expect(boxAround([])).toBeNull();
    expect(
      boxAround([
        [3, -1],
        [1, 4],
        [2, 2],
      ]),
    ).toEqual([1, -1, 3, 4]);
    expect(union(null, [0, 0, 1, 1])).toEqual([0, 0, 1, 1]);
    expect(union([0, 0, 1, 1], [-2, 0.5, 0.5, 3])).toEqual([-2, 0, 1, 3]);
    expect(contains([0, 0, 10, 10], [5, 10])).toBe(true);
    expect(contains([0, 0, 10, 10], [12, 5])).toBe(false);
    expect(contains([0, 0, 10, 10], [12, 5], 2)).toBe(true);
  });

  it("drops labels that would sit on one another, most important first", () => {
    const label = (id: string, x: number, y: number, always = false) => ({
      id,
      x,
      y,
      width: 30,
      height: 12,
      always,
    });
    const kept = placeLabels([
      label("GHC", 100, 100),
      label("NSH", 120, 104),
      label("WEH", 100, 130),
      label("DH", 160, 100),
    ]);
    // NSH overlaps GHC, which came first; the others are clear of everything kept.
    expect(kept.map((l) => l.id)).toEqual(["GHC", "WEH", "DH"]);
    // A marker already on the map takes its room; a label that must show (it has a marker) shows anyway.
    const taken = [{ x: 100, y: 100, width: 24, height: 24 }];
    expect(
      placeLabels([label("GHC", 100, 105), label("DH", 160, 100)], taken).map((l) => l.id),
    ).toEqual(["DH"]);
    expect(placeLabels([label("GHC", 100, 105, true)], taken).map((l) => l.id)).toEqual(["GHC"]);
  });
});

describe("floors on the map", () => {
  it("fits no closer than asked, and as close as a small box allows when there's no least span", () => {
    // 100 m by 50 m into 800 by 600 less 50 a side: 7 px a meter would fit, 4 is the most asked for.
    const walk = fitBox([1000, -2000, 1100, -1950], size, { padding: 50, minSpan: 0, maxScale: 4 });
    expect(walk.scale).toBeCloseTo(4);
    expect(centerOf(walk, size)).toEqual([1050, -1975]);
    const long = fitBox([1000, -2000, 1700, -1950], size, { padding: 50, minSpan: 0, maxScale: 4 });
    expect(long.scale).toBeCloseTo(1);
    // The default still keeps 250 m across.
    expect(fitBox([1000, -2000, 1100, -1950], size, { padding: 50 }).scale).toBeCloseTo(2);
  });

  it("splits a route into runs by floor that share their end points", () => {
    const levels = [null, null, "GHC-4", "GHC-4", "GHC-5", "NSH-3", "NSH-3", null];
    expect(runsOf(levels)).toEqual([
      { level: null, from: 0, to: 2 },
      { level: "GHC-4", from: 2, to: 4 },
      { level: "GHC-5", from: 4, to: 5 },
      { level: "NSH-3", from: 5, to: 7 },
      { level: null, from: 7, to: 7 },
    ]);
    expect(runsOf([])).toEqual([]);
    expect(runsOf(["DH-1", "DH-1"])).toEqual([{ level: "DH-1", from: 0, to: 1 }]);
    expect(levelOf("CUC-LL")).toBe("LL");
  });

  it("finds where a route changes floor, a climb of one stairwell as one change", () => {
    const points: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 1],
      [10, 2],
      [40, 2],
      [40, 3],
      [60, 3],
      [60, 4],
    ];
    // Up two floors in one stairwell, along the corridor, down one in another, then across into the next building.
    const levels = ["WEH-5", "WEH-5", "WEH-6", "WEH-7", "WEH-7", "WEH-6", "WEH-6", "DH-2"];
    expect(floorChanges(points, levels)).toEqual([
      { at: [10, 1], building: "WEH", from: "5", to: "7" },
      { at: [40, 3], building: "WEH", from: "7", to: "6" },
    ]);
    expect(floorChanges(points, [null, null, null, null, null, null, null, null])).toEqual([]);
  });

  it("groups only the markers that would sit on each other", () => {
    const at = (item: string, x: number, y: number) => ({ item, x, y });
    const clusters = clusterNear(
      [at("a", 100, 100), at("b", 110, 104), at("c", 300, 100), at("d", 104, 96)],
      27,
    );
    expect(clusters.map((c) => c.members)).toEqual([["a", "b", "d"], ["c"]]);
    expect(clusters[0]?.x).toBeCloseTo(104.67, 1);
    expect(clusters[1]).toEqual({ x: 300, y: 100, members: ["c"] });
    // A marker next to a row of three is as close to it as one next to a single marker.
    const row = clusterNear([at("a", 0, 0), at("b", 0, 0), at("c", 0, 0), at("d", 50, 0)], 27);
    expect(row.map((c) => c.members.length)).toEqual([4]);
    expect(clusterNear([at("a", 0, 0), at("d", 50, 0)], 27).map((c) => c.members.length)).toEqual([
      1, 1,
    ]);
  });

  it("says when two boxes touch", () => {
    const box = { x: 0, y: 0, width: 20, height: 10 };
    expect(overlaps(box, { x: 19, y: 0, width: 20, height: 10 })).toBe(true);
    expect(overlaps(box, { x: 21, y: 0, width: 20, height: 10 })).toBe(false);
    expect(overlaps(box, { x: 21, y: 0, width: 20, height: 10 }, 2)).toBe(true);
  });
});
