/* oxlint-disable eslint/max-lines-per-function, typescript/no-floating-promises -- Courseweave's tests, ported unchanged (decision 14); node:test awaits describe and it itself */
import { describe, it } from "node:test";
import { expect } from "../testing.ts";
import {
  reservationCodeNames,
  reservationCodes,
  reservationParts,
  reservationSummary,
} from "./reservations.ts";

describe("reservationSummary", () => {
  it("groups places by class", () => {
    expect(
      reservationSummary([
        "Some reservations are for Students in CIT",
        "Some reservations are for Students in CFA",
        "Some reservations are for Students in DC",
        "Some reservations are for First-Year in SCS",
      ]),
    ).toBe("students in CIT, CFA and DC; first-years in SCS");
  });

  it("handles lines without a group and unexpected wording", () => {
    expect(
      reservationSummary([
        "Some reservations are for Students",
        "Some reservations are for Students in SCS",
      ]),
    ).toBe("students in SCS; other students");
    expect(reservationSummary(["All reservations are for First-Year in M00"])).toBe(
      "first-years in M00",
    );
    expect(reservationSummary(["Some reservations are for Sophomore"])).toBe("sophomores");
    expect(reservationSummary(["Reserved for BXA majors"])).toBe("Reserved for BXA majors");
  });

  it("words other classes and majors naturally", () => {
    expect(
      reservationSummary([
        "Some reservations are for Phd Candidates in CS",
        "Some reservations are for Students with a primary major in ECE",
      ]),
    ).toBe("PhD candidates in CS; students with a primary major in ECE");
    expect(reservationSummary(["Some reservations are for 5th YR Students in ARC"])).toBe(
      "fifth-year students in ARC",
    );
  });

  it("names the codes it knows", () => {
    expect(
      reservationCodes([
        "Some reservations are for Students in DC",
        "Some reservations are for Students in QBA",
        "Some reservations are for First-Year in M00",
      ]),
    ).toBe("DC: Dietrich College, M00: MCS, undeclared");
    // A college code means the college, not the department with the same code.
    expect(
      reservationCodes([
        "Some reservations are for First-Year in SCS",
        "Some reservations are for Students in ECE",
      ]),
    ).toBe("SCS: School of Computer Science, ECE: Electrical & Computer Engineering");
  });
});

// The lists behind the two strings above, for a display that puts each entry on its own line.
describe("reservationParts", () => {
  it("has one entry for each class, worded and ordered as in the summary", () => {
    const lines = [
      "Some reservations are for Seniors",
      "Some reservations are for Seniors in SCS",
      "Some reservations are for Students in CIT",
      "Some reservations are for Students in CFA",
    ];
    expect(reservationParts(lines)).toEqual([
      "seniors in SCS",
      "students in CIT and CFA",
      "other seniors",
    ]);
    expect(reservationSummary(lines)).toBe(
      "seniors in SCS; students in CIT and CFA; other seniors",
    );
    expect(reservationParts(["All reservations are for First-Year in M00"])).toEqual([
      "first-years in M00",
    ]);
    expect(reservationParts([])).toEqual([]);
  });

  it("keeps a line in another shape whole, semicolons and all", () => {
    expect(
      reservationParts([
        "Reserved for BXA majors; others by permission",
        "Some reservations are for Students in CFA",
      ]),
    ).toEqual(["students in CFA", "Reserved for BXA majors; others by permission"]);
  });
});

describe("reservationCodeNames", () => {
  it("pairs each known code with its name, commas and all", () => {
    const lines = [
      "Some reservations are for Students in DC",
      "Some reservations are for Students in QBA",
      "Some reservations are for First-Year in M00",
      "Some reservations are for Sophomore in DC",
    ];
    expect(reservationCodeNames(lines)).toEqual([
      ["DC", "Dietrich College"],
      ["M00", "MCS, undeclared"],
    ]);
    expect(reservationCodes(lines)).toBe("DC: Dietrich College, M00: MCS, undeclared");
  });

  it("is empty when no line names a code", () => {
    expect(reservationCodeNames(["Some reservations are for Students"])).toEqual([]);
    expect(reservationCodeNames(["Reserved for BXA majors"])).toEqual([]);
  });
});
