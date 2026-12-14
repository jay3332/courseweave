// What each page tells search engines, in step with the web API, which writes the same into the page it serves
// (crates/courses-web-api/src/seo.rs; decision 25). The titles and descriptions come from seo.json, which both read.
// The app keeps the document's tags right as the student moves between pages; a crawler loads each address fresh
// and reads the server's.
import texts from "./seo.json" with { type: "json" };
import { departmentName, isDepartment } from "./departments.ts";

export const SITE_NAME: string = texts.siteName;
/** The home page's whole title. */
export const HOME_TITLE: string = texts.home.title;
export const SITE_DESCRIPTION: string = texts.home.description;

type ToolPath = keyof typeof texts.pages;

function isTool(path: string): path is ToolPath {
  return Object.hasOwn(texts.pages, path);
}

/** A tool's page name ("Schedule planner"), for its title. */
export function toolTitle(path: ToolPath): string {
  return texts.pages[path].title;
}

/** A department's page name: "Computer Science courses at Carnegie Mellon". */
export function departmentTitle(code: string): string {
  return texts.department.title.replace("{name}", departmentName(code));
}

/** A pathname without a trailing slash. */
function trimmed(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
}

/**
 * The one department the course list is narrowed to, when that makes it the department's page: a single known
 * department, and no search or requirement filter.
 */
export function departmentPage(params: URLSearchParams): string | null {
  const dept = (params.get("dept") ?? "").trim();
  if (dept === "" || dept.includes(",") || !isDepartment(dept)) return null;
  if ((params.get("q") ?? "").trim() !== "" || params.has("req")) return null;
  return dept;
}

/**
 * The one address a page is filed under, as a path with its query, or null for a page kept out of search engines
 * (someone's own, or one that needs a sign-in). Sorting, searching and filtering the course list is still the home
 * page; a course open beside the list is that course's page; the final exams dialog is the final exam schedule.
 */
export function canonicalPath(pathname: string, params: URLSearchParams): string | null {
  const path = trimmed(pathname);
  if (path === "/") {
    const course = /^(\d{2})-?(\d{3})$/u.exec(params.get("course") ?? "");
    if (course) return `/course/${course[1]}-${course[2]}`;
    const dept = departmentPage(params);
    return dept === null ? "/" : `/?dept=${encodeURIComponent(dept)}`;
  }
  const course = /^\/course\/(\d{2})-?(\d{3})$/u.exec(path);
  if (course) return `/course/${course[1]}-${course[2]}`;
  if (path === "/schedules" && params.get("finals") === "1") return "/finals";
  return isTool(path) ? path : null;
}

/**
 * A page's description, or null on a course's page, which writes its own (CourseHead.svelte). Pages without one of
 * their own carry the site's.
 */
export function pageDescription(pathname: string, params: URLSearchParams): string | null {
  const canonical = canonicalPath(pathname, params);
  if (canonical?.startsWith("/course/")) return null;
  if (canonical?.startsWith("/?dept=")) {
    const dept = departmentPage(params);
    if (dept !== null) return texts.department.description.replace("{name}", departmentName(dept));
  }
  return canonical !== null && isTool(canonical)
    ? texts.pages[canonical].description
    : SITE_DESCRIPTION;
}
