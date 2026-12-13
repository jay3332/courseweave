/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import type { RegistrarFinal } from "../../data/documents.ts";
import { indexTerm } from "../../core/data.ts";
import { resolveEntries } from "../../core/state/schedule-view.ts";
import type { ScheduleEntry } from "../../core/state/store.ts";
import type { Course, Day, Section, TermData } from "../../core/types.ts";
import {
  examDay,
  examRooms,
  examSectionLabel,
  finalWarnings,
  finalsIcs,
  fromSio,
  matchFinals,
  type MyFinal,
} from "./finals.ts";
import { filterFinals, finalRows, sortFinals } from "./finals-table.ts";

const sec = (name: string, parent: string | null = null, days: Day[] = [1, 3]): Section => ({
  name,
  kind: parent === null ? "lecture" : "section",
  parent,
  mini: null,
  mode: "IPE",
  instructors: [],
  meetings: [{ days, start: 600, end: 650, building: null, room: null }],
});
const course = (id: string, sections: Section[]): Course => ({
  id,
  code: `${id.slice(0, 2)}-${id.slice(2)}`,
  title: `Course ${id}`,
  units: 12,
  dept: "CS",
  level: "U",
  instructors: [],
  sections,
  crossListed: [],
});
const data: TermData = {
  term: {
    id: "F26",
    name: "Fall 2026",
    season: "fall",
    year: 2026,
    minis: [],
    classesBegin: "2026-08-24",
    classesEnd: "2026-12-04",
    noClasses: [],
  },
  courses: [
    course("15122", [sec("1"), sec("A", "1"), sec("2"), sec("B", "2")]),
    course("21127", [sec("1"), sec("2")]),
    course("76101", [sec("A"), sec("B")]),
    course("98012", [sec("A")]),
    // A section that stands alone, with no lecture number.
    course("97128", [{ ...sec("A"), kind: "section" }]),
  ],
};
const term = indexTerm(data);
const entry = (
  courseId: string,
  section: string | null,
  child: string | null = null,
): ScheduleEntry => ({
  courseId,
  section,
  child,
  passFail: false,
  color: 0,
  hidden: false,
});
const exam = (courseId: string, section: string, date: string, start: number): RegistrarFinal => ({
  courseId,
  section,
  title: "EXAM",
  date,
  start,
  end: start + 180,
  mode: "In Person",
  location: "To Be Announced",
  instructors: [],
});
const resolved = (entries: ScheduleEntry[]) =>
  resolveEntries({ id: "s", termId: "F26", name: "S", entries, createdAt: 0, updatedAt: 0 }, term);

describe("matchFinals", () => {
  it("matches the chosen lecture's exam, or the course's when every section shares one", () => {
    const finals = [
      exam("15122", "1", "2026-12-07", 510),
      exam("15122", "2", "2026-12-08", 510),
      exam("21127", "1", "2026-12-09", 780),
      exam("21127", "2", "2026-12-09", 780),
    ];
    const mine = matchFinals(
      resolved([entry("15122", "2", "B"), entry("21127", null), entry("76101", "A")]),
      finals,
    );
    expect(mine.map((f) => [f.code, f.match, f.exam?.date ?? null])).toEqual([
      ["15-122", "section", "2026-12-08"],
      ["21-127", "course", "2026-12-09"],
      ["76-101", "none", null],
    ]);
    // A shared exam belongs to no one section.
    expect(mine.map((f) => f.sectionLabel)).toEqual(["Lec 2", null, null]);
  });

  it("names the student's section as schedules do", () => {
    const finals = [
      exam("15122", "B", "2026-12-08", 510),
      exam("97128", "A", "2026-12-09", 510),
      exam("21127", "1", "2026-12-10", 510),
      exam("21127", "2", "2026-12-11", 510),
    ];
    const mine = matchFinals(
      resolved([entry("15122", "2", "B"), entry("97128", "A"), entry("21127", "1")]),
      finals,
    );
    expect(mine.map((f) => [f.code, f.match, f.sectionLabel])).toEqual([
      ["15-122", "section", "Rec B"],
      ["97-128", "section", "Sec A"],
      ["21-127", "section", "Lec 1"],
    ]);
  });

  it("calls a section the semester doesn't have a section, and an import's nothing", () => {
    const sections = term.courseById.get("15122")?.sections;
    expect(examSectionLabel({ section: "1" }, sections)).toBe("Lec 1");
    expect(examSectionLabel({ section: "W" }, sections)).toBe("Sec W");
    expect(examSectionLabel({ section: "W" })).toBe("Sec W");
    expect(examSectionLabel({ section: null }, sections)).toBeNull();
  });

  it("asks for a section when exams differ by section, and uses the SIO import when the registrar has none", () => {
    const finals = [exam("15122", "1", "2026-12-07", 510), exam("15122", "2", "2026-12-08", 510)];
    const sio = [
      {
        courseId: "98012",
        courseCode: "98-012",
        title: "StuCo final",
        startsAt: "2026-12-10T18:30:00Z",
        endsAt: "2026-12-10T20:30:00Z",
        location: "DH 2210",
      },
    ];
    const mine = matchFinals(resolved([entry("15122", null), entry("98012", "A")]), finals, sio);
    expect(mine.map((f) => f.match)).toEqual(["pick", "sio"]);
    // 18:30 UTC in December is 1:30 PM in Pittsburgh.
    expect(mine[1]?.exam?.start).toBe(810);
  });
});

const mine = (code: string, date: string, start: number): MyFinal => ({
  courseId: code.replace("-", ""),
  code,
  title: code,
  color: 0,
  match: "section",
  sectionLabel: "Lec 1",
  exam: {
    courseId: code.replace("-", ""),
    code,
    section: "1",
    title: code,
    date,
    start,
    end: start + 180,
    location: null,
    mode: "In Person",
    source: "registrar",
  },
});

describe("finalWarnings", () => {
  it("flags overlaps, back-to-back exams and three in 24 hours", () => {
    const warnings = finalWarnings([
      mine("15-122", "2026-12-07", 510),
      mine("21-127", "2026-12-07", 780),
      mine("76-101", "2026-12-07", 1050),
      mine("15-150", "2026-12-09", 510),
      mine("15-151", "2026-12-09", 600),
    ]);
    expect(warnings.map((w) => [w.kind, w.codes])).toEqual([
      ["back-to-back", ["15-122", "21-127"]],
      ["back-to-back", ["21-127", "76-101"]],
      ["overlap", ["15-150", "15-151"]],
      ["three-in-24", ["15-122", "21-127", "76-101"]],
    ]);
  });

  it("counts 24 hours across days and reports each run once", () => {
    const warnings = finalWarnings([
      mine("15-122", "2026-12-07", 1050),
      mine("21-127", "2026-12-08", 510),
      mine("76-101", "2026-12-08", 780),
      mine("15-150", "2026-12-08", 1050),
    ]);
    expect(warnings.filter((w) => w.kind === "three-in-24").map((w) => w.codes)).toEqual([
      ["15-122", "21-127", "76-101"],
      ["21-127", "76-101", "15-150"],
    ]);
  });
});

describe("finalsIcs", () => {
  it("writes one event per exam in Pittsburgh time", () => {
    const one = mine("15-122", "2026-12-07", 510).exam;
    if (one === null) throw new Error("no exam");
    const ics = finalsIcs([one], "Finals", new Date("2026-10-01T00:00:00Z"));
    expect(ics).toContain("DTSTART;TZID=America/New_York:20261207T083000");
    expect(ics).toContain("DTEND;TZID=America/New_York:20261207T113000");
    expect(ics).toContain("SUMMARY:15-122 final exam");
  });

  it("lists an exam's rooms, naming each building once", () => {
    expect(examRooms("DH 2210-DH 2315-DH A302")).toBe("DH 2210, 2315, A302");
    expect(examRooms("PH A20-A20A-A21")).toBe("PH A20, A20A, A21");
    expect(examRooms("CUC McConomy-GHC 4401-GHC 4307")).toBe("CUC McConomy, GHC 4401, 4307");
    expect(examRooms("CIC 1201 & CIC 1203")).toBe("CIC 1201, 1203");
    expect(examRooms("HH 1107-1206-1207-")).toBe("HH 1107, 1206, 1207");
    // One room and the registrar's notes stay as written.
    expect(examRooms("WEH 7500")).toBe("WEH 7500");
    expect(examRooms("TBD -assigned after mini-4 add deadline")).toBe("TBD -assigned after mini-4 add deadline");
    expect(examRooms("To Be Announced")).toBe("To Be Announced");
  });

  it("names the day", () => {
    expect(examDay("2026-12-07")).toBe("Monday, December 7");
  });

  it("reads SIO times in UTC", () => {
    const e = fromSio({
      courseId: "15122",
      courseCode: "15-122",
      title: "x",
      startsAt: "2026-05-04T12:30:00Z",
      endsAt: "2026-05-04T15:30:00Z",
      location: "",
    });
    expect([e.date, e.start, e.end, e.location]).toEqual(["2026-05-04", 510, 690, null]);
  });
});

describe("the registrar's table", () => {
  const rows = finalRows(
    [
      { ...exam("21127", "1", "2026-12-09", 780), instructors: ["JOHNSON GREGORY"] },
      exam("15122", "1", "2026-12-07", 510),
      exam("76101", "A", "2026-12-07", 1050),
    ],
    (id) => term.courseById.get(id),
  );

  it("names each exam's section, and finds it by that name", () => {
    expect(rows.map((r) => r.sectionLabel)).toEqual(["Lec 1", "Lec 1", "Lec A"]);
    const unknown = finalRows([exam("99999", "R", "2026-12-07", 510)], (id) =>
      term.courseById.get(id),
    );
    expect(unknown.map((r) => r.sectionLabel)).toEqual(["Sec R"]);
    expect(filterFinals(rows, "76-101 lec a").map((r) => r.exam.code)).toEqual(["76-101"]);
    expect(filterFinals(rows, "76-101 rec")).toEqual([]);
  });

  it("finds courses by number, title and instructor, within departments", () => {
    const codes = (q: string, depts: string[] = []) =>
      filterFinals(rows, q, depts).map((r) => r.exam.code);
    expect(codes("15-122")).toEqual(["15-122"]);
    expect(codes("15122")).toEqual(["15-122"]);
    expect(codes("course 21127")).toEqual(["21-127"]);
    expect(codes("johnson")).toEqual(["21-127"]);
    expect(codes("", ["CS"])).toEqual(["21-127", "15-122", "76-101"]);
    expect(codes("", ["MATH"])).toEqual([]);
  });

  it("sorts by course or by date", () => {
    expect(sortFinals(rows, "course").map((r) => r.exam.code)).toEqual([
      "15-122",
      "21-127",
      "76-101",
    ]);
    expect(sortFinals(rows, "date").map((r) => r.exam.code)).toEqual([
      "15-122",
      "76-101",
      "21-127",
    ]);
  });
});
