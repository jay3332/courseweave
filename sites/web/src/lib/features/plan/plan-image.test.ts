/* oxlint-disable typescript/no-floating-promises -- node:test awaits describe and it itself */
import { describe, it } from "node:test";
import type { ColumnView } from "../../core/degree/hooks.ts";
import type { PlanCourse, RecordEntryLike, TermPhase } from "../../core/plan.ts";
import type { AuditResult } from "../../core/plan-types.ts";
import { expect } from "../../testing.ts";
import {
  planImageLayout,
  planImageModel,
  planImageScale,
  type PlanImageInput,
  type PlanImageModel,
} from "./plan-image.ts";

const TITLES: Record<string, { title: string; units: number }> = {
  "15122": { title: "Principles of Imperative Computation", units: 12 },
  "21127": { title: "Concepts of Mathematics", units: 12 },
  "15213": { title: "Introduction to Computer Systems", units: 12 },
  "98317": { title: "Student Taught Courses (StuCo): Hype for Types", units: 3 },
};

function column(
  term: string,
  phase: TermPhase,
  parts: { planned?: PlanCourse[]; recorded?: RecordEntryLike[]; variable?: boolean } = {},
): ColumnView {
  const planned = parts.planned ?? [];
  const recorded = parts.recorded ?? [];
  const recordUnits = new Map(recorded.map((e) => [e.id, e.units ?? 0]));
  const units =
    planned.reduce((n, c) => n + (c.units ?? TITLES[c.courseId]?.units ?? 0), 0) +
    recorded.reduce((n, e) => n + (e.units ?? 0), 0);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the image reads only these totals
  const totals = { units, hasVariable: parts.variable === true } as ColumnView["totals"];
  return {
    term,
    phase,
    planned,
    recorded,
    fromRecordOnly: false,
    alsoRecorded: [],
    totals,
    recordUnits,
  };
}

function input(columns: ColumnView[], extra: Partial<PlanImageInput> = {}): PlanImageInput {
  return {
    plan: { name: "Four years", startTerm: columns[0]?.term ?? "F26" },
    derived: { columns, unitsOf: (id) => TITLES[id]?.units ?? null },
    catalog: null,
    audit: null,
    lookup: (id) => ({ title: TITLES[id]?.title }),
    ...extra,
  };
}

const taken: RecordEntryLike = {
  id: "r1",
  courseId: "15122",
  source: "taken",
  term: "F26",
  grade: "A",
  units: 12,
};

describe("planImageModel", () => {
  it("lists each academic year's semesters with their courses and units", () => {
    const model = planImageModel(
      input([
        column("F26", "past", { recorded: [taken] }),
        column("S27", "current", { planned: [{ id: "p1", courseId: "21127" }] }),
        column("F27", "future", { planned: [{ id: "p2", courseId: "15213" }] }),
      ]),
    );
    expect(model.title).toBe("Four years");
    expect(model.span).toBe("Fall 2026 to Fall 2027");
    expect(model.totalUnits).toBe(36);
    expect(model.years.map((y) => [y.label, y.units])).toEqual([
      ["2026–27", 24],
      ["2027–28", 12],
    ]);
    expect(model.years[0]?.terms.map((t) => [t.label, t.tag, t.units])).toEqual([
      ["Fall 2026", "Completed", 12],
      ["Spring 2027", "In progress", 12],
    ]);
    expect(model.years[1]?.terms[0]?.tag).toBeNull();
    expect(model.years[0]?.terms[1]?.rows).toEqual([
      { code: "21-127", title: "Concepts of Mathematics", units: 12, passFail: false },
    ]);
  });

  it("shows a course from the record without its grade", () => {
    const model = planImageModel(input([column("F26", "past", { recorded: [taken] })]));
    expect(model.years[0]?.terms[0]?.rows).toEqual([
      { code: "15-122", title: "Principles of Imperative Computation", units: 12, recorded: true },
    ]);
    expect(JSON.stringify(model)).not.toContain('"grade"');
  });

  it("marks pass/fail and a total that counts variable units at their minimum", () => {
    const model = planImageModel(
      input([
        column("F26", "future", {
          planned: [{ id: "p1", courseId: "98317", passFail: true }],
          variable: true,
        }),
      ]),
    );
    expect(model.years[0]?.terms[0]?.atLeast).toBe(true);
    expect(model.years[0]?.terms[0]?.rows[0]?.passFail).toBe(true);
    expect(model.span).toBe("Fall 2026");
  });

  it("leaves out years the plan has no semester in", () => {
    const model = planImageModel(input([column("M25", "past"), column("F26", "future")]));
    expect(model.years.map((y) => y.label)).toEqual(["2024–25", "2026–27"]);
  });

  it("names the chosen programs, not what's checked alongside them", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the names are read
    const audit = {
      programs: [
        { name: "EY2026 Pittsburgh", programName: "BS in Computer Science" },
        { name: "SCS General Education", attachedTo: 1 },
        { name: "Minor in Machine Learning" },
      ],
      unassigned: [],
    } as unknown as AuditResult;
    const model = planImageModel(input([column("F26", "future")], { audit }));
    expect(model.programs).toEqual(["BS in Computer Science", "Minor in Machine Learning"]);
  });

  it("leaves incoming credit out, and totals the semesters it shows", () => {
    const model = planImageModel(
      input([
        column("F26", "past", { recorded: [taken] }),
        column("S27", "future", { planned: [{ id: "p1", courseId: "21127" }] }),
      ]),
    );
    expect(model.totalUnits).toBe(24);
    expect(Object.keys(model)).toEqual(["title", "programs", "span", "totalUnits", "years"]);
  });
});

function model(terms: number[][]): PlanImageModel {
  const row = { code: "15-122", title: "Imperative", units: 12 };
  return {
    title: "Plan",
    programs: [],
    span: "Fall 2026",
    totalUnits: 0,
    years: terms.map((year, i) => ({
      label: `Year ${i + 1}`,
      units: 0,
      terms: year.map((rows) => ({
        label: "Term",
        tag: null,
        units: 0,
        atLeast: false,
        rows: Array.from({ length: rows }, () => row),
      })),
    })),
  };
}

describe("planImageLayout", () => {
  it("is two semesters wide, and three when a year has a summer", () => {
    const two = planImageLayout(model([[5, 5], [4]]));
    const three = planImageLayout(
      model([
        [5, 5, 1],
        [4, 4],
      ]),
    );
    expect(two.cols).toBe(2);
    expect(three.cols).toBe(3);
    expect(three.width).toBeGreaterThan(two.width);
    const last = three.years[0]?.cards.at(-1);
    expect((last?.x ?? 0) + (last?.w ?? 0)).toBe(three.width - 32);
  });

  it("makes a year's semesters as tall as its longest, and stacks the years", () => {
    const layout = planImageLayout(
      model([
        [2, 6],
        [0, 3],
      ]),
    );
    const [first, second] = layout.years;
    expect(first?.cards.map((c) => c.h)).toEqual([first?.cards[1]?.h, first?.cards[1]?.h]);
    // Three more courses, 26px each.
    expect((first?.cards[0]?.h ?? 0) - (second?.cards[0]?.h ?? 0)).toBe(3 * 26);
    const bottom = (first?.cards[0]?.y ?? 0) + (first?.cards[0]?.h ?? 0);
    expect(second?.y).toBeGreaterThan(bottom);
    const end = (second?.cards[0]?.y ?? 0) + (second?.cards[0]?.h ?? 0);
    expect(layout.height).toBe(end + 32);
  });

  it("gives an empty semester a line for its note", () => {
    const empty = planImageLayout(model([[0, 0]]));
    const one = planImageLayout(model([[1, 0]]));
    expect(empty.height).toBe(one.height);
  });
});

describe("planImageScale", () => {
  it("is 2 for an ordinary plan and less for one too large to draw at that", () => {
    expect(planImageScale(848, 1600)).toBe(2);
    const scale = planImageScale(1256, 5000);
    expect(scale).toBeLessThan(2);
    expect(1256 * scale * 5000 * scale).toBeLessThanOrEqual(16_000_001);
  });
});
