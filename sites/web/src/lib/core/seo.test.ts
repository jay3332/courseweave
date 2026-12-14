/* oxlint-disable typescript/no-floating-promises -- node:test awaits describe and it itself */
import { describe, it } from "node:test";
import { expect } from "../testing.ts";
import {
  canonicalPath,
  departmentPage,
  departmentTitle,
  HOME_TITLE,
  pageDescription,
  SITE_DESCRIPTION,
  SITE_NAME,
  toolTitle,
} from "./seo.ts";

const at = (address: string): [string, URLSearchParams] => {
  const url = new URL(address, "https://courses.test");
  return [url.pathname, url.searchParams];
};

describe("canonicalPath", () => {
  it("files the course list under the home page however it's sorted, searched or filtered", () => {
    for (const address of ["/", "/?term=S27", "/?q=systems&sort=units", "/?level=U&units=12"])
      expect(canonicalPath(...at(address))).toBe("/");
  });

  it("makes one department the department's page", () => {
    expect(canonicalPath(...at("/?dept=CS&term=S27&sort=units"))).toBe("/?dept=CS");
    // Several departments, a search, a requirement or an unknown department are still the home page.
    for (const address of [
      "/?dept=CS,ECE",
      "/?dept=CS&q=data",
      "/?dept=CS&req=1-2",
      "/?dept=NOPE",
      "/?dept=",
    ])
      expect(canonicalPath(...at(address))).toBe("/");
    expect(departmentPage(new URLSearchParams("dept=CS"))).toBe("CS");
    expect(departmentPage(new URLSearchParams("dept=CS,ECE"))).toBeNull();
  });

  it("gives a course one address, with or without the hyphen, a semester or a trailing slash", () => {
    for (const address of [
      "/course/15-122",
      "/course/15122?term=S27",
      "/course/15-122/",
      "/?course=15-122&dept=CS",
    ])
      expect(canonicalPath(...at(address))).toBe("/course/15-122");
    expect(canonicalPath(...at("/course/not-a-code"))).toBeNull();
  });

  it("names the tools, and the final exam schedule where its dialog is open", () => {
    expect(canonicalPath(...at("/schedules?term=S27&schedule=abc"))).toBe("/schedules");
    expect(canonicalPath(...at("/schedules?finals=1&term=F26"))).toBe("/finals");
    expect(canonicalPath(...at("/finals"))).toBe("/finals");
    expect(canonicalPath(...at("/plan?plan=abc"))).toBe("/plan");
    expect(canonicalPath(...at("/requisites?view=graph"))).toBe("/requisites");
  });

  it("keeps personal and signed-in pages out", () => {
    for (const address of [
      "/profile",
      "/profile/taken",
      "/instructors",
      "/instructors/someone",
      "/invite/abc",
      "/schedules/shared/abc",
      "/requisites/15-122",
      "/dev/ui",
      "/nowhere",
    ])
      expect(canonicalPath(...at(address))).toBeNull();
  });
});

describe("pageDescription", () => {
  it("describes the home page, a department and each tool", () => {
    expect(pageDescription(...at("/?q=x"))).toBe(SITE_DESCRIPTION);
    expect(pageDescription(...at("/?dept=CS"))).toBe(
      "Computer Science courses at Carnegie Mellon University: units, prerequisites, sections and the semesters each course is offered.",
    );
    expect(pageDescription(...at("/plan"))).toContain("Plan every semester");
    expect(pageDescription(...at("/schedules?finals=1"))).toContain("final exam dates");
    expect(pageDescription(...at("/profile"))).toBe(SITE_DESCRIPTION);
  });

  it("leaves a course's page to the course", () => {
    expect(pageDescription(...at("/course/15-122"))).toBeNull();
    expect(pageDescription(...at("/?course=15-122"))).toBeNull();
  });
});

describe("titles", () => {
  it("come from the file the server reads too", () => {
    expect(SITE_NAME).toBe("CMU Courses");
    expect(HOME_TITLE).toContain("Carnegie Mellon");
    expect(toolTitle("/finals")).toBe("Final exam schedule");
    expect(departmentTitle("CS")).toBe("Computer Science courses at Carnegie Mellon");
    expect(departmentTitle("ZZZ")).toBe("ZZZ courses at Carnegie Mellon");
  });
});
